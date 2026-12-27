// The provider catalog from the old Next.js settings page, limited to the
// providers the Rust server can call (OpenAI-compatible or handled
// specially). Copilot, Cloudflare, Replicate and the service integrations
// are left out until the server supports them.
export type ProviderKind = "recommended" | "model" | "gateway" | "integration";
export type ProviderSetup = "api-key" | "oauth";

export interface ProviderMeta {
  id: string;
  name: string;
  description: string;
  website: string;
  configured: boolean;
  defaultBaseUrl?: string;
  kind: ProviderKind;
  badge?: string;
  setup: ProviderSetup;
  shortDescription: string;
  recommendedModel?: string;
  tokenRef?: string;
  updatedAt?: string;
  models?: string[];
  /** True when models array came from a live API discovery (profile or env-key). False = static catalog placeholders. */
  modelsFromProfile?: boolean;
  modelsSource?: "api" | "profile" | "static" | "unavailable";
}

export const recommendedProviderIds = ["openai", "anthropic", "openrouter", "deepseek"];

export const providerCatalog: ProviderMeta[] = [
  {
    id: "minimax",
    defaultBaseUrl: "https://api.minimax.io/v1",
    name: "MiniMax",
    description: "MiniMax text and multimodal models.",
    website: "https://www.minimax.io/platform",
    configured: false,
    kind: "model",
    setup: "api-key",
    shortDescription: "MiniMax text and multimodal models.",
    recommendedModel: "MiniMax-M2.1",
    models: ["MiniMax-M2.1", "MiniMax-M2", "MiniMax-M2.1-lightning"],
  },
  {
    id: "openai",
    defaultBaseUrl: "https://api.openai.com/v1",
    name: "OpenAI",
    description: "GPT, o-series, realtime, and general purpose models.",
    website: "https://platform.openai.com/api-keys",
    configured: false,
    kind: "recommended",
    badge: "Most common",
    setup: "api-key",
    shortDescription: "GPT, o-series, realtime, and general purpose models.",
    recommendedModel: "gpt-4.1",
    models: ["gpt-4.1", "gpt-4o", "o4-mini", "gpt-4.1-mini"],
  },
  {
    id: "anthropic",
    defaultBaseUrl: "https://api.anthropic.com/v1",
    name: "Anthropic",
    description: "Claude models for reasoning, writing, and agents.",
    website: "https://console.anthropic.com/settings/keys",
    configured: false,
    kind: "recommended",
    badge: "Claude",
    setup: "api-key",
    shortDescription: "Claude models for reasoning, writing, and agents.",
    recommendedModel: "claude-sonnet-4-20250514",
    models: ["claude-sonnet-4-20250514", "claude-3-7-sonnet-latest", "claude-3-5-haiku-latest"],
  },
  {
    id: "openrouter",
    name: "OpenRouter",
    description: "One key for many providers including Qwen, DeepSeek, Claude, and Llama.",
    website: "https://openrouter.ai/keys",
    configured: false,
    kind: "gateway",
    badge: "200+ models",
    setup: "api-key",
    shortDescription: "One key for many providers including Qwen, DeepSeek, Claude, and Llama.",
    defaultBaseUrl: "https://openrouter.ai/api/v1",
    models: ["openai/gpt-4.1", "anthropic/claude-sonnet-4", "qwen/qwen3-235b-a22b"],
  },
  {
    id: "github",
    name: "GitHub Models",
    description: "GitHub Models Marketplace via Azure AI inference.",
    website: "https://github.com/settings/tokens",
    configured: false,
    kind: "gateway",
    badge: "Marketplace",
    setup: "api-key",
    shortDescription: "GitHub Models Marketplace via the Azure AI inference endpoint.",
    defaultBaseUrl: "https://models.inference.ai.azure.com",
  },
  { id: "google", defaultBaseUrl: "https://generativelanguage.googleapis.com/v1beta/openai", name: "Google", description: "Gemini Pro and Flash models.", website: "https://aistudio.google.com/app/apikey", configured: false, kind: "model", badge: "Gemini", setup: "api-key", shortDescription: "Gemini Pro and Flash models.", recommendedModel: "gemini-2.5-pro", models: ["gemini-2.5-pro", "gemini-2.5-flash", "gemini-1.5-pro"] },
  { id: "vertex", name: "Google Vertex AI", description: "Uses a service account in your project.", website: "https://console.cloud.google.com/iam-admin/serviceaccounts", configured: false, kind: "model", setup: "api-key", shortDescription: "Uses a service account in your project" },
  { id: "azure", name: "Azure OpenAI", description: "Your resource endpoint and key.", website: "https://portal.azure.com/", configured: false, kind: "model", setup: "api-key", shortDescription: "Your resource endpoint and key" },
  { id: "bedrock", name: "AWS Bedrock", description: "IAM role in your AWS account.", website: "https://console.aws.amazon.com/iam/", configured: false, kind: "model", setup: "api-key", shortDescription: "IAM role in your AWS account" },
  { id: "qwen", defaultBaseUrl: "https://dashscope-intl.aliyuncs.com/compatible-mode/v1", name: "Qwen", description: "Qwen models through Alibaba Cloud DashScope.", website: "https://dashscope.console.aliyun.com/apiKey", configured: false, kind: "model", badge: "Qwen", setup: "api-key", shortDescription: "Qwen models through Alibaba Cloud DashScope.", recommendedModel: "qwen-plus", models: ["qwen-plus", "qwen-max", "qwen2.5-coder-32b-instruct"] },
  { id: "xai", defaultBaseUrl: "https://api.x.ai/v1", name: "xAI", description: "Grok models from xAI.", website: "https://console.x.ai/", configured: false, kind: "model", badge: "Grok", setup: "api-key", shortDescription: "Grok models from xAI.", models: ["grok-3", "grok-3-mini", "grok-2-vision"] },
  { id: "mistral", defaultBaseUrl: "https://api.mistral.ai/v1", name: "Mistral", description: "Mistral, Pixtral, and Codestral models.", website: "https://console.mistral.ai/api-keys", configured: false, kind: "model", setup: "api-key", shortDescription: "Mistral, Pixtral, and Codestral models.", models: ["mistral-large-latest", "pixtral-large-latest", "codestral-latest"] },
  { id: "groq", defaultBaseUrl: "https://api.groq.com/openai/v1", name: "Groq", description: "Low-latency inference for open models.", website: "https://console.groq.com/keys", configured: false, kind: "model", badge: "Fast", setup: "api-key", shortDescription: "Low-latency inference for open models.", models: ["llama-3.3-70b-versatile", "deepseek-r1-distill-llama-70b", "mixtral-8x7b-32768"] },
  { id: "deepseek", defaultBaseUrl: "https://api.deepseek.com/v1", name: "DeepSeek", description: "DeepSeek chat, reasoning, and coder models.", website: "https://platform.deepseek.com/api_keys", configured: false, kind: "model", badge: "Low cost", setup: "api-key", shortDescription: "DeepSeek chat, reasoning, and coder models.", models: ["deepseek-chat", "deepseek-reasoner", "deepseek-coder"] },
  { id: "cohere", defaultBaseUrl: "https://api.cohere.ai/compatibility/v1", name: "Cohere", description: "Command models for RAG and enterprise agents.", website: "https://dashboard.cohere.com/api-keys", configured: false, kind: "model", setup: "api-key", shortDescription: "Command models for RAG and enterprise agents.", models: ["command-r-plus", "command-r", "command-a"] },
  { id: "fireworks", defaultBaseUrl: "https://api.fireworks.ai/inference/v1", name: "Fireworks", description: "Fast hosted open-source model inference.", website: "https://fireworks.ai/account/api-keys", configured: false, kind: "model", setup: "api-key", shortDescription: "Fast hosted open-source model inference." },
  { id: "perplexity", defaultBaseUrl: "https://api.perplexity.ai", name: "Perplexity", description: "Sonar models with web search grounding.", website: "https://www.perplexity.ai/settings/api", configured: false, kind: "model", badge: "Search", setup: "api-key", shortDescription: "Sonar models with web search grounding.", models: ["sonar", "sonar-pro", "sonar-reasoning-pro"] },
  { id: "together", defaultBaseUrl: "https://api.together.xyz/v1", name: "Together", description: "Hosted open-source models.", website: "https://api.together.ai/settings/api-keys", configured: false, kind: "model", setup: "api-key", shortDescription: "Hosted open-source models." },
  { id: "nebius", defaultBaseUrl: "https://api.studio.nebius.com/v1", name: "Nebius", description: "High-performance hosted models.", website: "https://studio.nebius.ai/", configured: false, kind: "model", setup: "api-key", shortDescription: "High-performance hosted models." },
  { id: "akash", defaultBaseUrl: "https://chatapi.akash.network/api/v1", name: "Akash", description: "Decentralized AI cloud endpoint.", website: "https://akash.network/", configured: false, kind: "model", setup: "api-key", shortDescription: "Decentralized AI cloud endpoint." },
];

export function isModelProvider(provider: ProviderMeta) {
  return provider.kind !== "integration";
}
