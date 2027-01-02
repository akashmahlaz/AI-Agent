use serde::{Deserialize, Serialize};
use serde_json::Value;
use uuid::Uuid;

pub type RunId = Uuid;

/// One message of a chat that began elsewhere.
#[derive(Debug, Clone, Deserialize)]
pub struct Earlier {
    /// "user" or "assistant".
    pub role: String,
    pub text: String,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct RunRequest {
    /// What was said before the task came here, oldest first: a chat from the
    /// terminal. Only the public API fills it.
    #[serde(skip)]
    pub earlier: Vec<Earlier>,
    /// Initial user prompt that kicks off the run.
    pub prompt: String,
    /// Provider-qualified model id. Defaults to "openai:gpt-4o-mini" if absent.
    #[serde(default)]
    pub model: Option<String>,
    /// Optional pre-existing conversation id; new one is created if absent.
    #[serde(default)]
    pub conversation_id: Option<Uuid>,
    /// Conversation channel. Defaults to coding for /api/coding and web for /api/chat proxies.
    #[serde(default)]
    pub channel: Option<String>,
    /// Optional workspace path override (must already exist & be inside the
    /// configured workspace root).
    #[serde(default)]
    pub workspace: Option<String>,
    /// Optional parent run id for child-agent/subagent tracing.
    #[serde(default)]
    pub parent_run_id: Option<Uuid>,
    /// Optional parent request id for Copilot-style request lineage.
    #[serde(default)]
    pub parent_request_id: Option<String>,
    /// Optional parent tool call id when this run was spawned by a tool.
    #[serde(default)]
    pub parent_tool_call_id: Option<String>,
    /// Optional provider/tool metadata stored with the run.
    #[serde(default)]
    pub metadata: Option<Value>,
    /// Reasoning effort hint forwarded to the provider. One of
    /// "none" | "auto" | "low" | "medium" | "high".
    /// Maps to OpenAI `reasoning_effort` and Anthropic `thinking.budget_tokens`.
    #[serde(default, alias = "reasoningLevel")]
    pub reasoning_level: Option<String>,
    /// Optional file attachments (typically images for vision models) that
    /// should be sent to the provider as structured content parts alongside
    /// the user prompt. Each entry must include a publicly fetchable URL.
    #[serde(default)]
    pub attachments: Option<Vec<AttachmentInput>>,
    /// GitHub repository (`owner/name`) to check out for a new coding
    /// conversation. Later runs in the conversation reuse its checkout.
    #[serde(default)]
    pub repo: Option<String>,
    /// More repositories for a new task, checked out beside `repo`.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub also_repos: Vec<String>,
    /// Branch to check out; the repository's default branch if absent.
    #[serde(default)]
    pub branch: Option<String>,
    /// New branch for the agent's work, created from `branch` when it
    /// publishes. Empty: the agent picks `lovecode/<chat id>`.
    #[serde(default)]
    pub work_branch: Option<String>,
    /// One of the workspace's own agents, @mentioned in the composer (key,
    /// name or handle): it works this message instead of the main agent.
    #[serde(default)]
    pub agent: Option<String>,
    /// Unattended (the benchmark): no workspace rules that would stop the
    /// agent to ask a person.
    #[serde(default)]
    pub solo: Option<bool>,
    /// Write a plan and change nothing (an automation that only plans).
    #[serde(default, skip_serializing_if = "Option::is_none", alias = "planOnly")]
    pub plan_only: Option<bool>,
    /// `baseline`: the agent as it was before the short prompt, tools on
    /// demand and the finish check, for the benchmark to compare.
    #[serde(default)]
    pub variant: Option<String>,
    /// The composer's Design option: draw options on a canvas, refine
    /// them, or build the picked one (agent/design.rs).
    #[serde(default)]
    pub design: Option<super::design::DesignReq>,
}

/// One attachment from the chat UI (uploaded via /uploads, stored in S3, etc.).
/// The runner converts these into provider-native content blocks
/// (OpenAI `image_url`, Anthropic `image` with URL source) for the first
/// user turn so vision-capable models can actually see the image.
#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct AttachmentInput {
    pub url: String,
    #[serde(default, alias = "mimeType", alias = "mime_type")]
    pub mime_type: Option<String>,
    #[serde(default)]
    pub name: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum RunStatus {
    Queued,
    Running,
    Paused,
    Completed,
    Failed,
    Cancelled,
}

impl RunStatus {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Queued => "queued",
            Self::Running => "running",
            Self::Paused => "paused",
            Self::Completed => "completed",
            Self::Failed => "failed",
            Self::Cancelled => "cancelled",
        }
    }
}

/// Internal event broadcast from the runner to subscribers (SSE clients).
///
/// `sequence` matches the `run_events.sequence` column so reconnecting clients
/// can replay-then-tail.
#[derive(Debug, Clone, Serialize)]
pub struct AgentEvent {
    pub sequence: i64,
    /// Raw payload as serialized for the AI SDK UI Message Stream Protocol.
    /// Each value is one `data: ...` SSE frame body.
    pub frame: serde_json::Value,
}
