import { defineEnvVars } from '@sveltejs/kit/env';

export const variables = defineEnvVars({
	/** The Ayos API (apps/api). Not a secret, so it's public and inlined. */
	PUBLIC_API_URL: {
		public: true as const,
		static: true as const,
		// Optional, so a missing value warns in src/lib/api.ts instead of failing the build.
		schema: (value: string | undefined) => value,
		description: 'Base URL of the Ayos API, e.g. http://localhost:8787'
	}
});
