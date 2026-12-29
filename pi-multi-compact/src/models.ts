import type { Api, Model } from "@earendil-works/pi-ai";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";

export type ChatModel = Model<Api>;

export function resolveConfiguredModel(
	ctx: Pick<ExtensionContext, "model" | "modelRegistry">,
	spec: string,
	label: string,
): ChatModel {
	const trimmed = spec.trim();
	if (!trimmed) {
		if (!ctx.model) throw new Error(`No active model is available for ${label} compaction`);
		return ctx.model;
	}
	const slash = trimmed.indexOf("/");
	if (slash <= 0 || slash === trimmed.length - 1) {
		throw new Error(`${label}.model must be provider/model-id, got ${JSON.stringify(trimmed)}`);
	}
	const provider = trimmed.slice(0, slash);
	const id = trimmed.slice(slash + 1);
	const model = ctx.modelRegistry.find(provider, id);
	if (!model) throw new Error(`${label} model ${trimmed} was not found in the model registry`);
	return model;
}

export async function resolveModelAuth(
	ctx: Pick<ExtensionContext, "modelRegistry">,
	model: ChatModel,
	label: string,
): Promise<{ apiKey: string | undefined; headers: Record<string, string> | undefined; env: Record<string, string> | undefined }> {
	const auth = await ctx.modelRegistry.getApiKeyAndHeaders(model);
	if (!auth.ok) throw new Error(`No credentials for ${label} model ${model.provider}/${model.id}: ${auth.error}`);
	return {
		apiKey: auth.apiKey,
		headers: auth.headers as Record<string, string> | undefined,
		env: auth.env,
	};
}
