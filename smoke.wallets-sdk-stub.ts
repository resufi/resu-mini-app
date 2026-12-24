// Stand-in for @crossmint/wallets-sdk in the jsdom smoke bundle. Only the base
// class extended by src/lib/deviceSignerStorage.ts is needed; the smoke test has
// no IndexedDB so the storage factory itself returns undefined.

export type BiometricPolicy = "always" | "once" | "session";
export type DeviceKeyAlgorithm = "p256" | "ml-dsa-87" | "ml-dsa-65";

export class DeviceSignerKeyStorage {
	protected readonly apiKey: string;

	constructor(apiKey: string) {
		this.apiKey = apiKey;
	}

	protected requireP256(algorithms: DeviceKeyAlgorithm[] | undefined): void {
		if (algorithms != null && !algorithms.includes("p256")) {
			throw new Error("This device signer key storage creates only P-256 keys");
		}
	}
}
