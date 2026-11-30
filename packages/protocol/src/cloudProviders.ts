import { z } from "zod";

export const CLOUD_PROVIDER_KINDS = ["bedrock", "vertex", "azure"] as const;
export type CloudProviderKind = typeof CLOUD_PROVIDER_KINDS[number];

const uuid = z.string().trim().regex(/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i);
export const CloudProviderSettingsSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("bedrock"), region: z.string().trim().regex(/^[a-z]{2}(?:-[a-z]+)+-\d$/) }),
  z.object({
    kind: z.literal("vertex"),
    project: z.string().trim().regex(/^[a-z0-9][a-z0-9-]{0,62}$/),
    location: z.string().trim().regex(/^(?:global|us|eu|[a-z]+-[a-z]+\d+)$/),
    serviceAccount: z.string().trim().email().max(250),
  }),
  z.object({
    kind: z.literal("azure"), tenant: uuid, client: uuid, subscription: uuid,
    resourceGroup: z.string().trim().regex(/^[\w.()-]{1,90}$/).refine((value) => value !== "." && value !== ".."),
    resource: z.string().trim().regex(/^[a-z\d][a-z\d-]{1,62}$/i),
  }),
]);
export type CloudProviderSettings = z.infer<typeof CloudProviderSettingsSchema>;
export const CloudCredentialSlotSchema = z.union([z.literal(0), z.literal(1)]);
export type CloudCredentialSlot = z.infer<typeof CloudCredentialSlotSchema>;
export const CloudCredentialRefSchema = z.string().regex(/^[A-F0-9]{32}$/);
export type CloudProviderConnection = CloudProviderSettings & { credentialRef?: string; credentialSlot?: CloudCredentialSlot };
export const CLOUD_KEY_PREFIX = "T3_CLOUD_KEY_";
export const cloudCredentialName = (name: string, ref: string) => `${CLOUD_KEY_PREFIX}${ref}_${name}`;

/** Keychain and environment names. Long PEMs and session tokens are split before saving in Windows. */
export const CLOUD_PROVIDER_SECRETS = {
  bedrock: {
    accessKey: ["T3_BEDROCK_ACCESS_KEY_ID"],
    secretKey: ["T3_BEDROCK_SECRET_ACCESS_KEY"],
    sessionToken: ["T3_BEDROCK_SESSION_TOKEN", "T3_BEDROCK_SESSION_TOKEN_2", "T3_BEDROCK_SESSION_TOKEN_3", "T3_BEDROCK_SESSION_TOKEN_4"],
  },
  vertex: {
    privateKey: ["T3_VERTEX_PRIVATE_KEY", "T3_VERTEX_PRIVATE_KEY_2", "T3_VERTEX_PRIVATE_KEY_3", "T3_VERTEX_PRIVATE_KEY_4"],
  },
  azure: {
    clientSecret: ["T3_AZURE_CLIENT_SECRET"],
  },
} as const;
