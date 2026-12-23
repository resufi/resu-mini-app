import { useEffect, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { t } from "../../i18n/index.ts";
import { shortAddress } from "../../lib/bridge.ts";
import { KeystoreError, MIN_PASSPHRASE_LENGTH } from "../../lib/evmKeystore.ts";
import sc from "../SolanaConnect/SolanaConnect.module.css";
import css from "./Bridge.module.css";
import mod from "./EvmKey.module.css";

export type KeyModalMode = "create" | "import" | "unlock" | "backup" | "export";

/** Keys generated during this flow, or revealed by the export flow. */
export type WalletBackup = {
	evm?: { address: string; privateKey: string };
	solana?: { address: string; secretKey: string };
};

function hasBackupKeys(backup: WalletBackup | null): backup is WalletBackup {
	return !!backup && (!!backup.evm || !!backup.solana);
}

export function EvmKeyModal({
	exportKey,
	hasKeystore,
	onCancel,
	onConfirmBackup,
	onCreate,
	onDisconnectTon,
	onDone,
	onImport,
	onUnlock,
	tonAddress,
}: {
	/** When set, the modal runs in export mode: ask for the passphrase and reveal the stored keys. */
	exportKey?: (passphrase: string) => Promise<WalletBackup>;
	hasKeystore: boolean;
	onCancel: () => void;
	onConfirmBackup?: () => void;
	onCreate?: (passphrase: string) => Promise<WalletBackup | null>;
	onDisconnectTon?: () => Promise<void>;
	/** Called from the "Done" button in export mode. */
	onDone?: () => void;
	onImport?: (
		privateKey: string,
		solanaSecretKey: string,
		passphrase: string,
	) => Promise<WalletBackup | null>;
	onUnlock?: (passphrase: string) => Promise<WalletBackup | null>;
	tonAddress: string;
}) {
	const exportFlow = !!exportKey;
	const [mode, setMode] = useState<KeyModalMode>(
		exportFlow ? "export" : hasKeystore ? "unlock" : "create",
	);
	const [passphrase, setPassphrase] = useState("");
	const [confirm, setConfirm] = useState("");
	const [privateKeyInput, setPrivateKeyInput] = useState("");
	const [solanaKeyInput, setSolanaKeyInput] = useState("");
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	const [backup, setBackup] = useState<WalletBackup | null>(null);
	const [copied, setCopied] = useState<string | null>(null);
	const [saved, setSaved] = useState(false);

	// The first-time backup screen must not be dismissed without confirming;
	// the export screen is a regular view the user can close at any time.
	const locked = mode === "backup" && !exportFlow;

	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			if (e.key === "Escape" && !locked && !busy) onCancel();
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [busy, locked, onCancel]);

	function switchMode(next: KeyModalMode) {
		if (busy || locked) return;
		setMode(next);
		setError(null);
		setPassphrase("");
		setConfirm("");
		setPrivateKeyInput("");
		setSolanaKeyInput("");
	}

	function validatePassphrase(): string | null {
		if (passphrase.length < MIN_PASSPHRASE_LENGTH) {
			return t("Passphrase must be at least {min} characters", { min: MIN_PASSPHRASE_LENGTH });
		}
		if (passphrase !== confirm) return t("Passphrases do not match");
		return null;
	}

	function mapError(e: unknown): string {
		if (e instanceof KeystoreError) {
			switch (e.code) {
				case "wrong-passphrase":
					return t("Wrong passphrase");
				case "invalid-key":
					return e.message === "Invalid secret key."
						? t("Invalid Solana secret key")
						: t("Invalid private key");
				case "unsupported":
					return t("This device does not support secure storage.");
				case "storage":
					return t("Could not save the wallet on this device.");
				case "corrupted":
					return t("The stored wallet is damaged.");
				case "no-keystore":
					return t("No wallet is stored for this TON address.");
			}
		}
		return e instanceof Error && e.message ? e.message : t("Something went wrong");
	}

	function showBackup(result: WalletBackup | null): boolean {
		if (!hasBackupKeys(result)) return false;
		setBackup(result);
		setSaved(false);
		setPassphrase("");
		setConfirm("");
		setPrivateKeyInput("");
		setSolanaKeyInput("");
		setMode("backup");
		return true;
	}

	async function handleUnlock(e: FormEvent) {
		e.preventDefault();
		if (busy) return;
		if (!passphrase) {
			setError(t("Enter your passphrase"));
			return;
		}
		setBusy(true);
		setError(null);
		try {
			const result = await onUnlock?.(passphrase);
			showBackup(result ?? null);
		} catch (err) {
			setError(mapError(err));
		} finally {
			setBusy(false);
		}
	}

	async function handleExport(e: FormEvent) {
		e.preventDefault();
		if (busy || !exportKey) return;
		if (!passphrase) {
			setError(t("Enter your passphrase"));
			return;
		}
		setBusy(true);
		setError(null);
		try {
			const result = await exportKey(passphrase);
			showBackup(result);
		} catch (err) {
			setError(mapError(err));
		} finally {
			setBusy(false);
		}
	}

	async function handleCreate(e: FormEvent) {
		e.preventDefault();
		if (busy) return;
		const invalid = validatePassphrase();
		if (invalid) {
			setError(invalid);
			return;
		}
		setBusy(true);
		setError(null);
		try {
			const result = await onCreate?.(passphrase);
			showBackup(result ?? null);
		} catch (err) {
			setError(mapError(err));
		} finally {
			setBusy(false);
		}
	}

	async function handleImport(e: FormEvent) {
		e.preventDefault();
		if (busy) return;
		if (!privateKeyInput.trim()) {
			setError(t("Enter your private key"));
			return;
		}
		const invalid = validatePassphrase();
		if (invalid) {
			setError(invalid);
			return;
		}
		setBusy(true);
		setError(null);
		try {
			const result = await onImport?.(privateKeyInput, solanaKeyInput, passphrase);
			showBackup(result ?? null);
		} catch (err) {
			setError(mapError(err));
		} finally {
			setBusy(false);
		}
	}

	async function copyValue(kind: string, value: string) {
		try {
			await navigator.clipboard.writeText(value);
			setCopied(kind);
			window.setTimeout(() => setCopied(null), 1500);
		} catch {
			// Clipboard can be blocked inside the Telegram webview: the text stays visible.
		}
	}

	const title =
		mode === "export"
			? t("Show backup keys")
			: mode === "unlock"
				? t("Unlock wallets")
				: mode === "backup"
					? exportFlow
						? t("Your private keys")
						: t("Back up your private keys")
					: t("Resu wallets");

	const backupCount = backup ? (backup.evm ? 1 : 0) + (backup.solana ? 1 : 0) : 0;

	const body = (
		<div
			className={sc.backdrop}
			onClick={(e) => e.target === e.currentTarget && !busy && !locked && onCancel()}
		>
			<div
				className={`${sc.modal} ${css.modal}`}
				role="dialog"
				aria-modal="true"
				aria-label={title}
			>
				{!locked && (
					<button
						type="button"
						className={`${sc.corner} ${sc.close}`}
						onClick={onCancel}
						disabled={busy}
						aria-label={t("Close")}
					>
						×
					</button>
				)}

				<div className={sc.head}>
					<h2 className={sc.title}>{title}</h2>
					{mode === "unlock" && (
						<p className={sc.hint}>
							{t("Enter your passphrase to unlock the wallets stored on this device for {address}.", {
								address: shortAddress(tonAddress),
							})}
						</p>
					)}
					{(mode === "create" || mode === "import") && (
						<p className={sc.hint}>
							{t("Your EVM and Solana wallets are stored only on this device, encrypted with your passphrase. They are never sent to any server.")}
						</p>
					)}
					{mode === "export" && (
						<p className={sc.hint}>
							{t("Enter your passphrase to see the private keys of the wallets stored on this device for {address}.", {
								address: shortAddress(tonAddress),
							})}
						</p>
					)}
					{mode === "backup" && !exportFlow && (
						<p className={sc.hint}>
							{t("This is the only time the private keys are shown. Save them in a safe place — they are the only way to recover your wallets on another device.")}
						</p>
					)}
					{mode === "backup" && exportFlow && (
						<p className={sc.hint}>
							{t("Import the EVM key into MetaMask and the Solana key into Phantom to use these wallets on another device.")}
						</p>
					)}
				</div>

				{mode === "export" && (
					<form className={css.body} onSubmit={(e) => void handleExport(e)}>
						<div className={css.field}>
							<span className={css.label}>{t("Passphrase")}</span>
							<input
								className={css.textInput}
								type="password"
								value={passphrase}
								onChange={(e) => {
									setPassphrase(e.target.value);
									setError(null);
								}}
								autoComplete="current-password"
								autoFocus
								disabled={busy}
							/>
						</div>
						{error && <p className={css.error}>{error}</p>}
						<button type="submit" className={css.submit} disabled={busy}>
							{busy ? t("Unlocking…") : t("Show keys")}
						</button>
						<button
							type="button"
							className={`${css.submit} ${css.submitGhost}`}
							disabled={busy}
							onClick={onCancel}
						>
							{t("Cancel")}
						</button>
					</form>
				)}

				{mode === "unlock" && (
					<form className={css.body} onSubmit={(e) => void handleUnlock(e)}>
						<div className={css.field}>
							<span className={css.label}>{t("Passphrase")}</span>
							<input
								className={css.textInput}
								type="password"
								value={passphrase}
								onChange={(e) => {
									setPassphrase(e.target.value);
									setError(null);
								}}
								autoComplete="current-password"
								autoFocus
								disabled={busy}
							/>
						</div>
						{error && <p className={css.error}>{error}</p>}
						<button type="submit" className={css.submit} disabled={busy}>
							{busy ? t("Unlocking…") : t("Unlock wallet")}
						</button>
						<button
							type="button"
							className={`${css.submit} ${css.submitGhost}`}
							disabled={busy}
							onClick={() => void onDisconnectTon?.()}
						>
							{t("Disconnect TON wallet")}
						</button>
					</form>
				)}

				{mode === "create" && (
					<div className={css.body}>
						<div className={css.chains}>
							<button
								type="button"
								className={`${css.chain} ${css.chainOn}`}
								onClick={() => switchMode("create")}
								disabled={busy}
							>
								{t("Create new")}
							</button>
							<button
								type="button"
								className={css.chain}
								onClick={() => switchMode("import")}
								disabled={busy}
							>
								{t("Import existing")}
							</button>
						</div>
						<ul className={mod.warn}>
							<li>{t("Your private keys are generated on your device and never leave it.")}</li>
							<li>
								<strong>
									{t("There is no password reset. If you lose your passphrase or clear your browser data, your wallets and funds are gone forever.")}
								</strong>
							</li>
							<li>{t("Right after creation you will see your private keys once. Write them down or store them in a password manager — anyone who has them can take your funds.")}</li>
						</ul>
						<form className={css.body} onSubmit={(e) => void handleCreate(e)}>
							<div className={css.field}>
								<span className={css.label}>{t("Passphrase")}</span>
								<input
									className={css.textInput}
									type="password"
									value={passphrase}
									onChange={(e) => {
										setPassphrase(e.target.value);
										setError(null);
									}}
									placeholder={t("At least {min} characters", { min: MIN_PASSPHRASE_LENGTH })}
									autoComplete="new-password"
									disabled={busy}
								/>
							</div>
							<div className={css.field}>
								<span className={css.label}>{t("Confirm passphrase")}</span>
								<input
									className={css.textInput}
									type="password"
									value={confirm}
									onChange={(e) => {
										setConfirm(e.target.value);
										setError(null);
									}}
									autoComplete="new-password"
									disabled={busy}
								/>
							</div>
							{error && <p className={css.error}>{error}</p>}
							<button type="submit" className={css.submit} disabled={busy}>
								{busy ? t("Creating…") : t("Create wallet")}
							</button>
						</form>
					</div>
				)}

				{mode === "import" && (
					<div className={css.body}>
						<div className={css.chains}>
							<button
								type="button"
								className={css.chain}
								onClick={() => switchMode("create")}
								disabled={busy}
							>
								{t("Create new")}
							</button>
							<button
								type="button"
								className={`${css.chain} ${css.chainOn}`}
								onClick={() => switchMode("import")}
								disabled={busy}
							>
								{t("Import existing")}
							</button>
						</div>
						<form className={css.body} onSubmit={(e) => void handleImport(e)}>
							<div className={css.field}>
								<span className={css.label}>{t("Private key")}</span>
								<input
									className={css.textInput}
									value={privateKeyInput}
									onChange={(e) => {
										setPrivateKeyInput(e.target.value);
										setError(null);
									}}
									placeholder="0x…"
									spellCheck={false}
									autoComplete="off"
									disabled={busy}
								/>
							</div>
							<div className={css.field}>
								<span className={css.label}>{t("Solana secret key (optional)")}</span>
								<input
									className={css.textInput}
									value={solanaKeyInput}
									onChange={(e) => {
										setSolanaKeyInput(e.target.value);
										setError(null);
									}}
									placeholder="base58… / [1,2,…]"
									spellCheck={false}
									autoComplete="off"
									disabled={busy}
								/>
								<span className={mod.hint}>
									{t("Leave blank to create a fresh Solana wallet. Accepts a base58 key or a JSON byte array.")}
								</span>
							</div>
							<div className={css.field}>
								<span className={css.label}>{t("Passphrase")}</span>
								<input
									className={css.textInput}
									type="password"
									value={passphrase}
									onChange={(e) => {
										setPassphrase(e.target.value);
										setError(null);
									}}
									placeholder={t("At least {min} characters", { min: MIN_PASSPHRASE_LENGTH })}
									autoComplete="new-password"
									disabled={busy}
								/>
							</div>
							<div className={css.field}>
								<span className={css.label}>{t("Confirm passphrase")}</span>
								<input
									className={css.textInput}
									type="password"
									value={confirm}
									onChange={(e) => {
										setConfirm(e.target.value);
										setError(null);
									}}
									autoComplete="new-password"
									disabled={busy}
								/>
							</div>
							{error && <p className={css.error}>{error}</p>}
							<button type="submit" className={css.submit} disabled={busy}>
								{busy ? t("Importing…") : t("Import wallet")}
							</button>
						</form>
					</div>
				)}

				{mode === "backup" && backup && (
					<div className={css.body}>
						{backup.evm && (
							<>
								<div className={css.field}>
									<span className={css.label}>{t("EVM address")}</span>
									<div className={css.address}>
										<span className={css.addressText}>{backup.evm.address}</span>
										<button
											type="button"
											className={css.copy}
											onClick={() => void copyValue("evm-address", backup.evm!.address)}
										>
											{copied === "evm-address" ? t("Copied") : t("Copy")}
										</button>
									</div>
								</div>
								<div className={css.field}>
									<span className={css.label}>{t("EVM private key")}</span>
									<div className={css.address}>
										<span className={`${css.addressText} ${mod.secret}`}>
											{backup.evm.privateKey}
										</span>
										<button
											type="button"
											className={css.copy}
											onClick={() => void copyValue("evm-key", backup.evm!.privateKey)}
										>
											{copied === "evm-key" ? t("Copied") : t("Copy")}
										</button>
									</div>
								</div>
							</>
						)}
						{backup.solana && (
							<>
								<div className={css.field}>
									<span className={css.label}>{t("Solana address")}</span>
									<div className={css.address}>
										<span className={css.addressText}>{backup.solana.address}</span>
										<button
											type="button"
											className={css.copy}
											onClick={() => void copyValue("solana-address", backup.solana!.address)}
										>
											{copied === "solana-address" ? t("Copied") : t("Copy")}
										</button>
									</div>
								</div>
								<div className={css.field}>
									<span className={css.label}>{t("Solana secret key")}</span>
									<div className={css.address}>
										<span className={`${css.addressText} ${mod.secret}`}>
											{backup.solana.secretKey}
										</span>
										<button
											type="button"
											className={css.copy}
											onClick={() => void copyValue("solana-key", backup.solana!.secretKey)}
										>
											{copied === "solana-key" ? t("Copied") : t("Copy")}
										</button>
									</div>
								</div>
							</>
						)}
						<ul className={mod.warn}>
							<li>{t("Never share your secret keys. Anyone who has them can take your funds.")}</li>
							{exportFlow && (
								<li>
									{t("Without these keys or your passphrase, the wallets cannot be restored if this device is lost or browser data is cleared.")}
								</li>
							)}
						</ul>
						{exportFlow ? (
							<button type="button" className={css.submit} onClick={() => (onDone ?? onCancel)()}>
								{t("Done")}
							</button>
						) : (
							<>
								<label className={mod.check}>
									<input
										type="checkbox"
										checked={saved}
										onChange={(e) => setSaved(e.target.checked)}
									/>
									<span>
										{backupCount > 1
											? t("I saved my private keys in a safe place")
											: t("I saved my secret key in a safe place")}
									</span>
								</label>
								<button
									type="button"
									className={css.submit}
									disabled={!saved}
									onClick={() => onConfirmBackup?.()}
								>
									{t("Continue")}
								</button>
							</>
						)}
					</div>
				)}
			</div>
		</div>
	);

	return createPortal(body, document.body);
}
