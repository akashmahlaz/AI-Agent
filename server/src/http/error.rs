use axum::{
    Json,
    http::StatusCode,
    response::{IntoResponse, Response},
};
use serde::Serialize;
use thiserror::Error;

pub type AppResult<T> = Result<T, AppError>;

#[derive(Debug, Error)]
pub enum AppError {
    #[error("bad request: {0}")]
    BadRequest(String),
    #[error("unauthorized")]
    Unauthorized,
    #[error("conflict: {0}")]
    Conflict(String),
    #[error("forbidden: {0}")]
    Forbidden(String),
    #[error("not found: {0}")]
    NotFound(String),
    /// A status, a short code and extra fields the page shows (an expired
    /// invite's sender, the account an invite is for).
    #[error("{1}: {2}")]
    Detail(StatusCode, &'static str, String, serde_json::Value),
    #[error("service unavailable: {0}")]
    ServiceUnavailable(String),
    #[error(transparent)]
    Sqlx(#[from] sqlx::Error),
    #[error("internal server error: {0}")]
    Internal(String),
}

#[derive(Serialize)]
struct ErrorBody<'a> {
    error: &'a str,
    message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    detail: Option<serde_json::Value>,
}

impl IntoResponse for AppError {
    fn into_response(self) -> Response {
        let (status, code) = match &self {
            Self::BadRequest(_) => (StatusCode::BAD_REQUEST, "bad_request"),
            Self::Unauthorized => (StatusCode::UNAUTHORIZED, "unauthorized"),
            Self::Conflict(_) => (StatusCode::CONFLICT, "conflict"),
            Self::Forbidden(_) => (StatusCode::FORBIDDEN, "forbidden"),
            Self::NotFound(_) => (StatusCode::NOT_FOUND, "not_found"),
            Self::Detail(status, code, _, _) => (*status, *code),
            Self::ServiceUnavailable(_) => (StatusCode::SERVICE_UNAVAILABLE, "service_unavailable"),
            Self::Sqlx(_) | Self::Internal(_) => {
                (StatusCode::INTERNAL_SERVER_ERROR, "internal_server_error")
            }
        };

        tracing::warn!(status = %status, error = %self, "request failed");

        let (message, detail) = match self {
            Self::Detail(_, _, message, detail) => (message, Some(detail)),
            Self::BadRequest(m) | Self::Conflict(m) | Self::Forbidden(m) | Self::NotFound(m) | Self::ServiceUnavailable(m) => (m, None),
            other => (other.to_string(), None),
        };
        // A rate limit says when to come back, in the header too.
        let retry = if code == "rate_limited" { detail.as_ref().and_then(|d| d["retry_after"].as_u64()) } else { None };
        let body = Json(ErrorBody { error: code, message, detail });

        let mut res = (status, body).into_response();
        if let Some(secs) = retry {
            res.headers_mut().insert(axum::http::header::RETRY_AFTER, axum::http::HeaderValue::from(secs));
        }
        res
    }
}

impl From<argon2::password_hash::Error> for AppError {
    fn from(error: argon2::password_hash::Error) -> Self {
        tracing::warn!(%error, "password hash operation failed");
        Self::Internal("password hash operation failed".into())
    }
}
