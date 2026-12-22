import { useEffect, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { t } from "../../i18n/index.ts";
import { shortAddress } from "../../lib/bridge.ts";
import { KeystoreError, MIN_PASSPHRASE_LENGTH } from "../../lib/evmKeystore.ts";
import sc from "../SolanaConnect/SolanaConnect.module.css";
import css from "./Bridge.module.css";
import mod from "./EvmKey.module.css";

export type KeyModalMode = "create" | "import" | "unlock" | "backup";

export function EvmKeyModal({
	hasKeystore,
	onCancel,
	onConfirmBackup,
	onCreate,
	onDisconnectTon,
	onImport,
	onUnlock,
	tonAddress,
}: {
	hasKeystore: boolean;
	onCancel: () => void;
	onConfirmBackup: () => void;
	onCreate: (passphrase: string) => Promise<{ privateKey: string; address: string }>;
	onDisconnectTon: () => Promise<void>;
	onImport: (privateKey: string, passphrase: string) => Promise<void>;
	onUnlock: (passphrase: string) => Promise<void>;
	tonAddress: string;
}) {
	const [mode, setMode] = useState<KeyModalMode>(hasKeystore ? "unlock" : "create");
	const [passphrase, setPassphrase] = useState("");
	const [confirm, setConfirm] = useState("");
	const [privateKeyInput, setPrivateKeyInput] = useState("");
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	const [backup, setBackup] = useState<{ privateKey: string; address: string } | null>(null);
	const [copied, setCopied] = useState<"key" | "address" | null>(null);
	const [saved, setSaved] = useState(false);

	const locked = mode === "backup";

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
					return t("Invalid private key");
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
			await onUnlock(passphrase);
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
			const created = await onCreate(passphrase);
			setBackup(created);
			setPassphrase("");
			setConfirm("");
			setMode("backup");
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
			await onImport(privateKeyInput, passphrase);
		} catch (err) {
			setError(mapError(err));
		} finally {
			setBusy(false);
		}
	}

	async function copyValue(kind: "key" | "address", value: string) {
		try {
			await navigator.clipboard.writeText(value);
			setCopied(kind);
			window.setTimeout(() => setCopied(null), 1500);
		} catch {
			// Clipboard can be blocked inside the Telegram webview: the text stays visible.
		}
	}

	const title =
		mode === "unlock"
			? t("Unlock EVM wallet")
			: mode === "backup"
				? t("Back up your private key")
				: t("EVM wallet");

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
							{t("Enter your passphrase to unlock the EVM wallet stored on this device for {address}.", {
								address: shortAddress(tonAddress),
							})}
						</p>
					)}
					{(mode === "create" || mode === "import") && (
						<p className={sc.hint}>
							{t("Your EVM wallet is stored only on this device, encrypted with your passphrase. It is never sent to any server.")}
						</p>
					)}
					{mode === "backup" && (
						<p className={sc.hint}>
							{t("This is the only time the private key is shown. Save it in a safe place — it is the only way to recover your wallet on another device.")}
						</p>
					)}
				</div>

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
							onClick={() => void onDisconnectTon()}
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
							<li>{t("Your private key is generated on your device and never leaves it.")}</li>
							<li>{t("Resu cannot recover your wallet if you lose your passphrase or private key.")}</li>
							<li>{t("Back up your private key right after creation. Anyone who has it can take your funds.")}</li>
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
						<div className={css.field}>
							<span className={css.label}>{t("Wallet address")}</span>
							<div className={css.address}>
								<span className={css.addressText}>{backup.address}</span>
								<button
									type="button"
									className={css.copy}
									onClick={() => void copyValue("address", backup.address)}
								>
									{copied === "address" ? t("Copied") : t("Copy")}
								</button>
							</div>
						</div>
						<div className={css.field}>
							<span className={css.label}>{t("Private key")}</span>
							<div className={css.address}>
								<span className={`${css.addressText} ${mod.secret}`}>{backup.privateKey}</span>
								<button
									type="button"
									className={css.copy}
									onClick={() => void copyValue("key", backup.privateKey)}
								>
									{copied === "key" ? t("Copied") : t("Copy")}
								</button>
							</div>
						</div>
						<ul className={mod.warn}>
							<li>{t("Never share your private key. Anyone who has it can take your funds.")}</li>
						</ul>
						<label className={mod.check}>
							<input
								type="checkbox"
								checked={saved}
								onChange={(e) => setSaved(e.target.checked)}
							/>
							<span>{t("I saved my private key in a safe place")}</span>
						</label>
						<button
							type="button"
							className={css.submit}
							disabled={!saved}
							onClick={onConfirmBackup}
						>
							{t("Continue")}
						</button>
					</div>
				)}
			</div>
		</div>
	);

	return createPortal(body, document.body);
}
