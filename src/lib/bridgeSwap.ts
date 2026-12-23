import {
	isHtlcOrderQuote,
	type ChainAddress,
	type Omniston,
	type Order,
	type QuoteOfType,
	type RegisterSignedOrderRequest,
} from "@ston-fi/omniston-sdk-react";
import type { useTonConnectUI } from "@tonconnect/ui-react";
import {
	createPublicClient,
	defineChain,
	encodeAbiParameters,
	hexToBytes,
	http,
	parseAbi,
	parseAbiParameters,
	parseSignature,
	parseUnits,
	serializeCompactSignature,
	signatureToCompactSignature,
	type Address,
	type Chain,
	type Hex,
} from "viem";
import type { ChainId } from "./chains.ts";
import { evmChain, evmRpc } from "./evm.ts";
import {
	integratorAddressOnEvm,
	integratorAddressOnTon,
	OMNISTON_INTEGRATOR_FEE_PIPS,
	type BridgeAsset,
} from "./bridge.ts";
import {
	createAssetChainAddress,
	ensureOrderQuote,
	generateHtlcHashlock,
	generateHtlcSecret,
	hexToBase64,
	isSuccessfulTradeStatus,
	isTerminalTradeStatus,
} from "./omniston.ts";

export type OrderQuote = QuoteOfType<"order">;
export type TonConnectUiController = ReturnType<typeof useTonConnectUI>[0];

function bridgeViemChain(chainKey: string): Chain {
	const id = chainKey as ChainId;
	const params = evmChain(id);
	return defineChain({
		id: params.chainId,
		name: params.name,
		nativeCurrency: params.nativeCurrency,
		rpcUrls: {
			default: { http: [evmRpc(id)] as [string, ...string[]] },
		},
	});
}

function bridgeTransport(chainKey: string) {
	return http(evmRpc(chainKey as ChainId));
}

export function createBridgePublicClient(chainKey: string) {
	return createPublicClient({
		chain: bridgeViemChain(chainKey),
		transport: bridgeTransport(chainKey),
	});
}

/**
 * Minimal EVM signer needed by the bridge: the embedded Crossmint wallet signs
 * EIP-712 payloads (the EIP-2612 permit and the Omniston order) and submits
 * transactions through its own relayer; no local key ever exists here.
 */
export type BridgeEvmSigner = {
	address: string;
	signTypedData(typed: {
		domain: Record<string, unknown>;
		types: Record<string, Array<{ name: string; type: string }>>;
		primaryType: string;
		message: Record<string, unknown>;
	}): Promise<Hex>;
};

export function requestOrderQuote({
	amount,
	inputAsset,
	omnistonClient,
	outputAsset,
}: {
	amount: string;
	inputAsset: BridgeAsset;
	omnistonClient: Omniston;
	outputAsset: BridgeAsset;
}): Promise<OrderQuote> {
	const outputIsTon = outputAsset.id.chain.$case === "ton";
	const integratorAddressString = outputIsTon
		? integratorAddressOnTon()
		: integratorAddressOnEvm();

	return new Promise<OrderQuote>((resolve, reject) => {
		const quoteStream = omnistonClient.requestForQuote({
			inputAsset: inputAsset.id as never,
			outputAsset: outputAsset.id as never,
			amount: {
				$case: "inputUnits",
				value: parseUnits(amount, inputAsset.meta.decimals).toString(),
			},
			integratorAddress: integratorAddressString
				? ({
						chain: {
							$case: outputAsset.id.chain.$case,
							value: integratorAddressString,
						},
					} as ChainAddress)
				: undefined,
			integratorFeePips: integratorAddressString ? OMNISTON_INTEGRATOR_FEE_PIPS : undefined,
			settlementParams: [
				{
					params: {
						$case: "order",
						value: {},
					},
				},
			],
		});

		const cleanup = () => {
			subscription.unsubscribe();
		};

		const subscription = quoteStream.subscribe({
			next: (event) => {
				if (event?.$case === "quoteUpdated") {
					cleanup();
					try {
						resolve(ensureOrderQuote(event.value));
					} catch (error) {
						reject(error);
					}
					return;
				}

				if (event?.$case === "noQuote") {
					cleanup();
					reject(new Error("No Omniston quote is currently available for this route."));
				}
			},
			error: (error) => {
				cleanup();
				reject(error);
			},
			complete: () => {
				cleanup();
				reject(new Error("Omniston quote stream closed before a quote was received."));
			},
		});
	});
}

export async function executeTonSourcedSwap({
	inputAsset,
	inputWalletAddress,
	onWalletSigned,
	omnistonClient,
	outputAsset,
	outputWalletAddress,
	quote,
	tonConnectUiController,
}: {
	inputAsset: BridgeAsset;
	inputWalletAddress: string;
	onWalletSigned: () => void;
	omnistonClient: Omniston;
	outputAsset: BridgeAsset;
	outputWalletAddress: string;
	quote: OrderQuote;
	tonConnectUiController: TonConnectUiController;
}) {
	const sourceAddress = createAssetChainAddress(inputAsset, inputWalletAddress);
	const destinationAddress = createAssetChainAddress(outputAsset, outputWalletAddress);
	const { htlcSecrets, transaction } = await buildTonEscrowTransferForSwap({
		destinationAddress,
		omnistonClient,
		quote,
		sourceAddress,
	});

	await tonConnectUiController.sendTransaction({
		validUntil: Math.floor(Date.now() / 1000) + 5 * 60,
		from: tonConnectUiController.account?.address,
		messages: transaction.messages.map((message) => ({
			address: message.targetAddress,
			amount: message.sendAmount,
			payload: hexToBase64(message.payload),
			stateInit: message.jettonWalletStateInit
				? hexToBase64(message.jettonWalletStateInit)
				: undefined,
		})),
	});
	onWalletSigned();

	await waitForTrackedOrderSettlement({
		htlcSecrets,
		inputAsset,
		inputWalletAddress,
		omnistonClient,
		quote,
	});
}

export async function executeEvmSourcedSwap({
	inputAsset,
	inputWalletAddress,
	onWalletSigned,
	omnistonClient,
	outputAsset,
	outputWalletAddress,
	quote,
	signer,
}: {
	inputAsset: BridgeAsset;
	inputWalletAddress: string;
	onWalletSigned: () => void;
	omnistonClient: Omniston;
	outputAsset: BridgeAsset;
	outputWalletAddress: string;
	quote: OrderQuote;
	signer: BridgeEvmSigner;
}) {
	if (signer.address.toLowerCase() !== inputWalletAddress.toLowerCase()) {
		throw new Error("Wallet account does not match the withdrawal address.");
	}

	const chainKey = inputAsset.id.chain.$case;
	const publicClient = createBridgePublicClient(chainKey);

	const sourceAddress = createAssetChainAddress(inputAsset, inputWalletAddress);
	const destinationAddress = createAssetChainAddress(outputAsset, outputWalletAddress);
	const { htlcSecrets, registerRequest } = await buildSignedOrderRegistration({
		inputAsset,
		omnistonClient,
		publicClient,
		quote,
		signer,
		inputWalletAddress: sourceAddress,
		outputWalletAddress: destinationAddress,
	});

	onWalletSigned();
	await omnistonClient.orderRegisterSignedOrder(registerRequest);
	await waitForTrackedOrderSettlement({
		htlcSecrets,
		inputAsset,
		inputWalletAddress,
		omnistonClient,
		quote,
	});
}

const ERC20_NONCES_ABI = parseAbi(["function nonces(address owner) view returns (uint256)"]);

const EIP2612_PERMIT_TYPES = {
	Permit: [
		{ name: "owner", type: "address" },
		{ name: "spender", type: "address" },
		{ name: "value", type: "uint256" },
		{ name: "nonce", type: "uint256" },
		{ name: "deadline", type: "uint256" },
	],
} as const;

const EIP2612_PERMIT_PARAMETERS = parseAbiParameters(
	"address owner, address spender, uint256 value, uint256 nonce, uint256 deadline",
);

type BridgePublicClient = ReturnType<typeof createBridgePublicClient>;

async function buildEip2612PermitData({
	asset,
	ownerAddress,
	publicClient,
	quote,
	signer,
}: {
	asset: BridgeAsset;
	ownerAddress: Address;
	publicClient: BridgePublicClient;
	quote: OrderQuote;
	signer: BridgeEvmSigner;
}) {
	if (!isHtlcOrderQuote(quote)) {
		throw new Error("Only HTLC-backed cross-chain order quotes can be authorized with EIP-2612.");
	}

	if (asset.id.chain.$case !== "arbitrum" && asset.id.chain.$case !== "base") {
		throw new Error("EIP-2612 permit flow is only supported for ERC-20 assets.");
	}

	const permitConfig = (() => {
		if ("permit" in asset) {
			return asset.permit;
		}

		throw new Error("EIP-2612 permit config is missing for the asset.");
	})();

	const tokenAddress = asset.id.chain.value.kind.value as Address;
	const spenderAddress = quote.settlementData.value.srcProtocolContractAddress.chain
		.value as Address;
	const nonce = await publicClient.readContract({
		address: tokenAddress,
		abi: ERC20_NONCES_ABI,
		functionName: "nonces",
		args: [ownerAddress],
	});
	const deadline = BigInt(Math.floor(Date.now() / 1000) + 60 * 60);
	const permitMessage = {
		owner: ownerAddress,
		spender: spenderAddress,
		value: BigInt(quote.inputUnits),
		nonce,
		deadline,
	};

	const permitSignature = await signer.signTypedData({
		domain: permitConfig.domain as unknown as Record<string, unknown>,
		types: EIP2612_PERMIT_TYPES as unknown as Record<string, Array<{ name: string; type: string }>>,
		primaryType: "Permit",
		message: permitMessage as unknown as Record<string, unknown>,
	});

	return {
		encodedPermitData: encodeEip2612PermitData(permitMessage),
		permitSignature: hexToBytes(permitSignature),
		usePermit2: false as const,
	};
}

function encodeEip2612PermitData(message: {
	owner: Address;
	spender: Address;
	value: bigint;
	nonce: bigint;
	deadline: bigint;
}) {
	return hexToBytes(
		encodeAbiParameters(EIP2612_PERMIT_PARAMETERS, [
			message.owner,
			message.spender,
			message.value,
			message.nonce,
			message.deadline,
		]),
	);
}

async function buildSignedOrderRegistration({
	inputAsset,
	omnistonClient,
	publicClient,
	quote,
	signer,
	inputWalletAddress,
	outputWalletAddress,
}: {
	inputAsset: BridgeAsset;
	omnistonClient: Omniston;
	publicClient: BridgePublicClient;
	quote: OrderQuote;
	signer: BridgeEvmSigner;
	inputWalletAddress: ChainAddress;
	outputWalletAddress: ChainAddress;
}) {
	if (!isHtlcOrderQuote(quote)) {
		throw new Error(
			"Only HTLC-backed cross-chain order quotes are supported for EVM-sourced swaps.",
		);
	}

	const htlcSecrets = Array.from({ length: 4 }, generateHtlcSecret);
	const permitData = await buildEip2612PermitData({
		asset: inputAsset,
		ownerAddress: inputWalletAddress.chain.value as Address,
		publicClient,
		quote,
		signer,
	});

	const evmOrderPayload = await omnistonClient.evmBuildOrderPayload({
		quoteId: quote.quoteId,
		ownerSrcAddress: inputWalletAddress,
		traderDstAddress: outputWalletAddress,
		traderDstDiscloseAddress: outputWalletAddress,
		...permitData,
		htlcSecrets: {
			secretMode: {
				$case: "provided",
				value: {
					hashes: htlcSecrets.map((secret) =>
						generateHtlcHashlock(secret, quote.settlementData.value.htlcHashingFunction),
					),
				},
			},
		},
	});

	const orderTypedData = JSON.parse(evmOrderPayload.typedData) as {
		domain: {
			chainId: number | string;
			verifyingContract: `0x${string}`;
			[key: string]: unknown;
		};
		message: {
			makerAsset: `0x${string}`;
			[key: string]: unknown;
		};
		primaryType: string;
		types: Record<string, Array<{ name: string; type: string }>>;
	};

	const chainId = Number(orderTypedData.domain.chainId);

	const orderSignature = await signer.signTypedData({
		...orderTypedData,
		domain: {
			...orderTypedData.domain,
			chainId,
		},
	});

	const registerRequest: RegisterSignedOrderRequest = {
		quoteId: quote.quoteId,
		ownerSrcAddress: inputWalletAddress,
		signedOrder: {
			order: {
				$case: "evmV1",
				value: {
					encodedOrder: encodeTypedData(orderTypedData),
					signature: encodeCompactSignature(orderSignature),
					orderExtension: evmOrderPayload.orderExtension,
				},
			},
		},
		serializedOrderDetails: evmOrderPayload.serializedOrderDetails,
	};

	return {
		htlcSecrets,
		registerRequest,
	};
}

async function waitForTrackedOrderSettlement({
	htlcSecrets,
	inputAsset,
	inputWalletAddress,
	omnistonClient,
	quote,
}: {
	htlcSecrets?: Uint8Array[];
	inputAsset: BridgeAsset;
	inputWalletAddress: string;
	omnistonClient: Omniston;
	quote: OrderQuote;
}) {
	const revealedSecrets = Array.from({ length: htlcSecrets?.length ?? 0 }, () => false);
	const stream = await omnistonClient.orderTrack({
		quoteId: quote.quoteId,
		traderAddress: createAssetChainAddress(inputAsset, inputWalletAddress),
	});

	return new Promise<void>((resolve, reject) => {
		const subscription = stream.subscribe({
			next: (event) => {
				if (event?.$case !== "order") {
					return;
				}

				const order: Order = event.value;

				if (htlcSecrets) {
					discloseReadyHtlcSecrets({
						htlcSecrets,
						omnistonClient,
						quoteId: quote.quoteId,
						revealedSecrets,
						executions: order.executions,
					});
				}

				if (!isTerminalTradeStatus(order.status)) {
					return;
				}

				subscription.unsubscribe();

				if (isSuccessfulTradeStatus(order.status)) {
					resolve();
					return;
				}

				reject(new Error(`Omniston order settlement ended with status ${order.status}.`));
			},
			error: reject,
		});
	});
}

async function buildTonEscrowTransferForSwap({
	destinationAddress,
	omnistonClient,
	quote,
	sourceAddress,
}: {
	destinationAddress: ChainAddress;
	omnistonClient: Omniston;
	quote: OrderQuote;
	sourceAddress: ChainAddress;
}) {
	if (isHtlcOrderQuote(quote)) {
		const htlcSecrets = Array.from({ length: 4 }, generateHtlcSecret);

		return {
			htlcSecrets,
			transaction: await omnistonClient.tonBuildEscrowTransfer({
				quoteId: quote.quoteId,
				transferSrcAddress: sourceAddress,
				refundSrcAddress: sourceAddress,
				gasExcessAddress: sourceAddress,
				traderDstAddress: destinationAddress,
				traderDstDiscloseAddress: destinationAddress,
				ownerSrcAddress: sourceAddress,
				htlcSecrets: {
					secretMode: {
						$case: "provided",
						value: {
							hashes: htlcSecrets.map((secret) =>
								generateHtlcHashlock(secret, quote.settlementData.value.htlcHashingFunction),
							),
						},
					},
				},
			}),
		};
	}

	return {
		htlcSecrets: undefined,
		transaction: await omnistonClient.tonBuildEscrowTransfer({
			quoteId: quote.quoteId,
			transferSrcAddress: sourceAddress,
			refundSrcAddress: sourceAddress,
			gasExcessAddress: sourceAddress,
			traderDstAddress: destinationAddress,
			ownerSrcAddress: sourceAddress,
		}),
	};
}

function discloseReadyHtlcSecrets({
	executions,
	htlcSecrets,
	omnistonClient,
	quoteId,
	revealedSecrets,
}: {
	executions: Order["executions"];
	htlcSecrets: Uint8Array[];
	omnistonClient: Omniston;
	quoteId: string;
	revealedSecrets: boolean[];
}) {
	executions.forEach((execution, index) => {
		const secret = htlcSecrets[index];

		if (!secret || revealedSecrets[index] || !execution.outputPositionPhase) {
			return;
		}

		void omnistonClient.orderDiscloseHtlcSecret({
			quoteId,
			executionIndex: index,
			secret,
		});

		revealedSecrets[index] = true;
	});
}

function encodeCompactSignature(signature: Hex) {
	const parsedSignature = parseSignature(signature);
	const compactSignature = signatureToCompactSignature(parsedSignature);

	return hexToBytes(serializeCompactSignature(compactSignature));
}

function encodeTypedData(typedData: {
	message: Record<string, unknown>;
	primaryType: string;
	types: Record<string, Array<{ name: string; type: string }>>;
}) {
	return hexToBytes(
		encodeAbiParameters(
			typedData.types[typedData.primaryType] as never,
			typedData.types[typedData.primaryType].map((item) => typedData.message[item.name]) as never,
		),
	);
}
