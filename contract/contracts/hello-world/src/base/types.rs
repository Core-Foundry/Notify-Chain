use crate::base::events::{AuditAction, NotificationPriority};
use soroban_sdk::{contracttype, Address, BytesN, Map, String, Vec};

/// Current notification payload protocol version.
///
/// Bump this when making breaking changes to the on-chain notification schema.
/// Off-chain consumers should reject payloads whose `version` they do not support.
///
/// | Version | Date       | Notes                                      |
/// |---------|------------|--------------------------------------------|
/// | 1       | 2026-07-26 | Initial versioned notification payloads    |
pub const CURRENT_NOTIFICATION_VERSION: u32 = 1;

/// Stable schema identifier for the notification payload schema (issue #1349).
///
/// Downstream applications use this identifier together with
/// [`CURRENT_NOTIFICATION_VERSION`] to determine the exact structure expected
/// for a contract event payload. The identifier names the *family* of schema
/// (it does not change when the version is bumped); the version distinguishes
/// individual schema revisions.
///
/// Versioning rules:
/// - Additive, backwards-compatible changes (e.g. new optional fields) bump
///   [`CURRENT_NOTIFICATION_VERSION`] by one minor step and keep this identifier.
/// - Breaking changes (field removal, type change, reordering) bump
///   [`CURRENT_NOTIFICATION_VERSION`] and must be documented in the table above.
/// - Consumers must reject payloads whose `schema_id` they do not recognise, or
///   whose `schema_version` they do not support, and should fall back to the
///   legacy path (payloads without schema fields are treated as version 1).
pub const NOTIFICATION_EVENT_SCHEMA_ID: &str = "autoshare.notification.event";

/// Schema identifier for archived notification records.
///
/// Archived records are immutable snapshots of processed notifications and use
/// their own schema family so consumers can distinguish them from live events.
pub const ARCHIVED_NOTIFICATION_SCHEMA_ID: &str = "autoshare.notification.archived";

/// Schema identifier for audit records.
///
/// Audit records are append-only lifecycle entries; their schema is versioned
/// independently of notification payloads.
pub const AUDIT_RECORD_SCHEMA_ID: &str = "autoshare.notification.audit";

/// AutoShare group details.
///
/// # Field ordering (storage optimization — issue #371)
///
/// Fixed-width scalars are grouped together before the variable-length heap
/// fields to keep the XDR-encoded representation compact:
///
/// 1. Identity       — `id` (BytesN<32>, fixed 32 bytes)
/// 2. Ownership      — `creator` (Address)
/// 3. Priority       — `priority` (enum, small discriminant)
/// 4. Counters       — `usage_count`, `total_usages_paid` (u32 each, 4 bytes)
/// 5. Flag           — `is_active` (bool, 1 byte — packed next to u32 counters)
/// 6. Variable-len   — `name` (String), `members` (Vec)
///
/// Placing `is_active` adjacent to the u32 counter fields (rather than after
/// the variable-length `members` Vec) keeps all fixed-width fields together and
/// avoids a scattered layout in the XDR stream.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AutoShareDetails {
    /// Unique group identifier.
    pub id: BytesN<32>,
    /// Address that currently administers this group (initially its creator).
    pub creator: Address,
    /// Default notification priority for events emitted by this group.
    pub priority: NotificationPriority,
    /// Remaining usage credits for this group.
    pub usage_count: u32,
    /// Cumulative usages purchased across all top-ups.
    pub total_usages_paid: u32,
    /// Whether the group is currently active (can receive usage).
    pub is_active: bool,
    /// Human-readable name of the group.
    pub name: String,
    /// Members and their payout percentages (must sum to 100 when non-empty).
    pub members: Vec<GroupMember>,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct GroupMember {
    pub address: Address,
    pub percentage: u32,
}

/// A notification stored on-chain with a bounded lifetime.
///
/// The notification is considered **expired** — and therefore invalid for any
/// further interaction — once the ledger timestamp reaches `expires_at`.
///
/// A notification can also be **revoked** before its expiration by an authorized
/// sender. Once revoked, the notification becomes inactive and cannot be
/// interacted with. Revoked notifications maintain their state for auditing
/// and transparency.
///
/// # Field ordering (storage optimization — issue #371)
///
/// Fixed-width fields are grouped before the optional heap-allocated fields:
///
/// 1. Identity    — `id` (BytesN<32>)
/// 2. Ownership   — `creator` (Address)
/// 3. Priority    — `priority` (enum, small discriminant)
/// 4. Timestamps  — `created_at`, `expires_at` (u64 each, adjacent)
/// 5. Revocation  — `revoked_at` (Option<u64>), `revoked_by` (Option<Address>)
///
/// Keeping both u64 timestamps adjacent avoids interleaving fixed and variable
/// fields in the XDR stream.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ScheduledNotification {
    /// Unique notification identifier.
    pub id: BytesN<32>,
    /// Address that scheduled this notification.
    pub creator: Address,
    /// Delivery priority assigned at scheduling time; determines processing order.
    pub priority: NotificationPriority,
    /// Ledger timestamp (seconds) at which the notification was scheduled.
    pub created_at: u64,
    /// Ledger timestamp (seconds) at or after which the notification is expired.
    pub expires_at: u64,
    /// Ledger timestamp (seconds) at which the notification was revoked, if revoked.
    pub revoked_at: Option<u64>,
    /// Address that revoked the notification, or None if not revoked.
    pub revoked_by: Option<Address>,
    /// Whether the notification has been confirmed as delivered.
    pub delivered: bool,
    /// Ledger timestamp (seconds) at which delivery was confirmed, if any.
    pub delivered_at: Option<u64>,
    /// Address that recalled the notification, or None if not recalled.
    pub recalled_by: Option<Address>,
    /// Ledger timestamp (seconds) at which the notification was recalled, if recalled.
    pub recalled_at: Option<u64>,
    /// Notification title (required metadata for off-chain processing)
    pub title: String,
    /// Protocol version of this notification payload (see [`CURRENT_NOTIFICATION_VERSION`]).
    pub version: u32,
    /// Stable schema identifier for this payload (see [`NOTIFICATION_EVENT_SCHEMA_ID`]).
    ///
    /// Consumers use this together with `version` to select the correct
    /// deserialization schema. Payloads emitted before issue #1349 omit this
    /// field and must be treated as `NOTIFICATION_EVENT_SCHEMA_ID` at
    /// version `1` for backwards compatibility.
    pub schema_id: String,
    /// Schema version of this payload; mirrors `version` and is provided so
    /// consumers can key off a single, explicitly named field.
    pub schema_version: u32,
    /// Functional category for TaskBounty records.  `OptTaskCategory::None` on
    /// existing notifications and on scheduling calls that do not supply a category.
    /// Set via `set_task_category` or at scheduling time (Task 4).
    pub task_category: OptTaskCategory,
    /// Current revision counter for this submission (Task 2).
    pub revision: u32,
}

/// Mutable descriptive metadata for an AutoShare group (notification channel).
///
/// Stored separately from [`AutoShareDetails`] so updates never touch membership,
/// usage counts, or other subscriber-facing state.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ChannelMetadata {
    /// Channel / group identifier (AutoShare id).
    pub channel_id: BytesN<32>,
    /// Human-readable description of the channel.
    pub description: String,
    /// Optional custom key-value metadata (validated before storage).
    pub custom_fields: Map<String, String>,
    /// Ledger timestamp of the last metadata update.
    pub updated_at: u64,
}

/// Immutable archive copy of a processed (expired / cancelled / delivered) notification.
///
/// Active storage is cleared after archival; records remain queryable via archive keys
/// so no payload data is lost.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ArchivedNotification {
    /// Original notification identifier.
    pub id: BytesN<32>,
    /// Address that scheduled this notification.
    pub creator: Address,
    /// Original creation timestamp.
    pub created_at: u64,
    /// Original expiration timestamp.
    pub expires_at: u64,
    /// Notification title.
    pub title: String,
    /// Protocol version at archival time.
    pub version: u32,
    /// Ledger timestamp when the record was archived.
    pub archived_at: u64,
    /// Reason the notification left active storage (`expired`, `cancelled`, `delivered`).
    pub archive_reason: String,
    /// Stable schema identifier for archived records (see [`ARCHIVED_NOTIFICATION_SCHEMA_ID`]).
    pub schema_id: String,
    /// Schema version of this archived record; mirrors `version`.
    pub schema_version: u32,
}

/// A single on-chain payment record.
///
/// # Field ordering (storage optimization — issue #371)
///
/// Fixed-width scalars are grouped together to avoid interleaving variable-
/// length and fixed-width fields in the XDR stream:
///
/// 1. Identity    — `user` (Address), `group_id` (BytesN<32>)
/// 2. Scalars     — `usages_purchased` (u32), `timestamp` (u64),
///                  `amount_paid` (i128) — ordered narrow → wide
///
/// Previously `amount_paid` (i128, 16 bytes) was sandwiched between the u32
/// and u64 fields.  Ordering narrow → wide keeps all numeric fields together
/// and is easier to reason about.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PaymentHistory {
    /// Address of the user who made the payment.
    pub user: Address,
    /// Identifier of the group the payment was for.
    pub group_id: BytesN<32>,
    /// Number of usage credits purchased.
    pub usages_purchased: u32,
    /// Ledger timestamp (seconds) at which the payment was made.
    pub timestamp: u64,
    /// Total amount paid in the token's smallest unit.
    pub amount_paid: i128,
}

/// Immutable record of a single notification lifecycle event.
///
/// Records are appended to persistent storage in order of occurrence and can
/// never be modified or deleted after creation, satisfying the audit-log
/// immutability requirement.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AuditRecord {
    /// Sequential, 1-based index assigned at append time. Provides a stable
    /// ordering handle for range queries.
    pub seq: u64,
    /// The notification identifier this record belongs to (all-zeros for
    /// contract-level actions such as pause/unpause).
    pub notification_id: BytesN<32>,
    /// Which lifecycle stage this record represents.
    pub action: AuditAction,
    /// Who triggered the action (caller or creator).
    pub actor: Address,
    /// Ledger timestamp (seconds) when the action occurred.
    pub timestamp: u64,
    /// Stable schema identifier for audit records (see [`AUDIT_RECORD_SCHEMA_ID`]).
    pub schema_id: String,
    /// Schema version of this audit record (see [`CURRENT_NOTIFICATION_VERSION`]).
    pub schema_version: u32,
}

// ============================================================================
// Template Registry  (Issue #352)
// ============================================================================

/// A reusable notification template stored on-chain.
///
/// Senders can register a template once and reference its `id` in subsequent
/// notifications instead of resending identical payload data, reducing
/// transaction size and gas cost.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct NotificationTemplate {
    /// Unique identifier for this template.
    pub id: BytesN<32>,
    /// Address that created and owns the template. Only the owner may update it.
    pub owner: Address,
    /// Human-readable name for the template (max 100 characters).
    pub name: String,
    /// The reusable notification content/payload stored with this template.
    pub content: String,
    /// Ledger timestamp (seconds) when the template was first registered.
    pub created_at: u64,
    /// Ledger timestamp (seconds) when the template was last updated, if ever.
    pub updated_at: Option<u64>,
}

// ============================================================================
// Group Membership Invitations
// ============================================================================

/// An outstanding invitation to join an AutoShare group.
///
/// Invitations carry an absolute ledger timestamp (`expires_at`) after which
/// they can no longer be accepted. `accept_invitation` compares the stored
/// timestamp against `env.ledger().timestamp()` via [`crate::base::clock`]
/// and rejects expired invitations with [`crate::base::errors::Error::InvitationExpired`].
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Invitation {
    /// Unique invitation identifier.
    pub id: BytesN<32>,
    /// Group the invitee would join on acceptance.
    pub group_id: BytesN<32>,
    /// Address that issued the invitation (the group creator).
    pub creator: Address,
    /// Address being invited.
    pub invitee: Address,
    /// Payout percentage assigned to the invitee upon acceptance. The sum of
    /// all member percentages (including this one) must equal 100.
    pub percentage: u32,
    /// Ledger timestamp (seconds) at or after which the invitation is expired.
    pub expires_at: u64,
    /// Ledger timestamp (seconds) when the invitation was created.
    pub created_at: u64,
}

// ============================================================================
// Submission Review Tracking
// ============================================================================

/// Explicit review state of a contributor submission against a bounty task.
///
/// Values are fixed-width integers so they serialise compactly on chain and
/// can be matched exactly by off-chain indexers.
#[contracttype]
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum ReviewStatus {
    /// Submitted and awaiting review (initial state of every submission).
    Pending = 0,
    /// A reviewer has opened the submission for review.
    UnderReview = 1,
    /// Review finished with acceptance (terminal state).
    Approved = 2,
    /// Review finished with rejection (terminal state).
    Rejected = 3,
}

/// A contributor submission record for a bounty task, with its review status.
///
/// The task owner (the creator of the referenced scheduled notification) is
/// the only account authorized to advance `status`.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SubmissionRecord {
    /// Unique submission identifier.
    pub id: BytesN<32>,
    /// Identifier of the bounty task (scheduled notification) submitted against.
    pub task_id: BytesN<32>,
    /// Address that created the submission.
    pub submitter: Address,
    /// Current review status of the submission.
    pub status: ReviewStatus,
    /// Ledger timestamp (seconds) when the submission was created.
    pub created_at: u64,
    /// Ledger timestamp (seconds) when the review status last changed.
    pub updated_at: u64,
}

// ============================================================================
// Task Metadata
// ============================================================================

/// Mutable descriptive metadata for a bounty task (scheduled notification).
///
/// Stored separately from [`ScheduledNotification`] so metadata corrections
/// never touch immutable task properties such as its identifier, creator,
/// priority, deadlines, or delivery/revocation state.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct TaskMetadata {
    /// Task (scheduled notification) identifier this metadata belongs to.
    pub task_id: BytesN<32>,
    /// Corrected task description.
    pub description: String,
    /// Optional supporting key-value metadata (validated before storage).
    pub custom_fields: Map<String, String>,
    /// Ledger timestamp of the last metadata update (`0` when never set).
    pub updated_at: u64,
}

/// Read-only grouped view of related contract configuration and state (issue #1201).
///
/// All fields are returned by `get_state_snapshot` in a single call so off-chain
/// consumers see a consistent view without making independent queries. Fields
/// that have never been written are represented with their documented default
/// or `None`; no snapshot field uses a sentinel value.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ContractStateSnapshot {
    /// Current admin address. `None` before `initialize_admin` is called.
    pub admin: Option<Address>,
    /// Pending admin after a two-step ownership transfer, if one is in progress.
    pub pending_owner: Option<Address>,
    /// Whether privileged operations are currently paused. `false` by default.
    pub paused: bool,
    /// Active schema version. `0` means no version has been configured.
    pub schema_version: u32,
    /// Version of the on-chain notification payload format.
    pub notification_version: u32,
    /// Notification limits: payload size, expiration window and batch size.
    pub limits: NotificationLimits,
}

/// Protocol-level configurable limits for notifications.
/// Allows administrators to set boundaries on notification sizes,
/// expiration periods, and batch operation sizes.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct NotificationLimits {
    /// Maximum size in bytes for a notification payload
    pub max_payload_size: u32,
    /// Maximum number of seconds a notification can be scheduled to expire
    pub max_expiration_seconds: u64,
    /// Minimum number of seconds before a notification can expire
    pub min_expiration_seconds: u64,
    /// Maximum number of notifications in a batch operation
    pub max_batch_size: u32,
}

// ============================================================================
// Task 1 — Contributor Deadline Extension Requests
// ============================================================================

/// Status of a contributor's deadline extension request.
///
/// Only `Pending` requests may be decided; once a decision is recorded the
/// status is immutable.
#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum ExtensionStatus {
    /// Request has been submitted and is awaiting the owner's decision.
    Pending = 0,
    /// The task owner approved the request; the deadline has been updated.
    Approved = 1,
    /// The task owner rejected the request; the deadline is unchanged.
    Rejected = 2,
}

/// A contributor's request for a deadline extension on a TaskBounty record.
///
/// Stored under `DataKey::ExtensionRequest(task_id, requester)` so each
/// contributor can hold at most one active request per task.
///
/// # Field ordering (storage optimisation)
///
/// Fixed-width fields precede variable-length ones:
/// 1. Identity — `task_id` (BytesN<32>), `requester` (Address)
/// 2. Timestamps — `proposed_deadline`, `requested_at` (u64 each)
/// 3. Status — `status` (enum, small discriminant)
/// 4. Variable — `reason` (Option<String>)
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ExtensionRequest {
    /// The TaskBounty (notification) identifier this request belongs to.
    pub task_id: BytesN<32>,
    /// Contributor who submitted the request.
    pub requester: Address,
    /// The proposed new deadline (absolute ledger timestamp in seconds).
    pub proposed_deadline: u64,
    /// Ledger timestamp when the request was submitted.
    pub requested_at: u64,
    /// Current lifecycle status of the request.
    pub status: ExtensionStatus,
    /// Optional free-text reason provided by the contributor.
    pub reason: Option<String>,
}

// ============================================================================
// Task 2 — Submission Revision History
// ============================================================================

/// A single historical revision snapshot for a submission.
///
/// Each time a contributor calls `revise_submission`, the previous content
/// is preserved here before the active record is overwritten.  Records are
/// keyed by `DataKey::RevisionRecord(submission_id, revision_number)`.
///
/// # Field ordering (storage optimisation)
///
/// Fixed-width fields before variable-length ones:
/// 1. Identity — `submission_id` (BytesN<32>)
/// 2. Scalars  — `revision` (u32), `recorded_at` (u64)
/// 3. Variable — `content_snapshot` (String)
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RevisionRecord {
    /// The submission identifier this revision belongs to.
    pub submission_id: BytesN<32>,
    /// The revision number *before* this snapshot was taken (1-based; 0 means
    /// the original pre-revision state).
    pub revision: u32,
    /// Ledger timestamp when this snapshot was recorded.
    pub recorded_at: u64,
    /// Content/payload snapshot at this revision point.
    pub content_snapshot: String,
}

// ============================================================================
// Task 3 — Member Role Classifications
// ============================================================================

/// Role assigned to a member within an AutoShare group.
///
/// `Admin` members can manage group settings and promote / demote other
/// members.  `Member` is the default role given on group creation or when a
/// new member is added without an explicit role.
///
/// # Discriminant values
/// Fixed integers ensure stable XDR serialisation across deployments.
#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum MemberRole {
    /// Ordinary member — can receive notifications but cannot administer
    /// the group.
    Member = 0,
    /// Administrator — full group management rights.
    Admin = 1,
}

// ============================================================================
// Task 4 — Task Category Identifiers
// ============================================================================

/// Functional category for a TaskBounty record.
///
/// Each variant corresponds to a normalised slug that off-chain consumers use
/// to route, filter, and display tasks.  The slug is surfaced in the
/// `TaskCategoryAssigned` event's `task_category_slug` field.
///
/// # Supported categories and their slugs
///
/// | Variant        | Slug           | Description                              |
/// |----------------|----------------|------------------------------------------|
/// | `BugFix`       | `"bug_fix"`    | Defect fixes in existing code/systems.   |
/// | `Feature`      | `"feature"`    | New feature development.                 |
/// | `Documentation`| `"docs"`       | Writing or improving documentation.      |
/// | `Security`     | `"security"`   | Security audits, patches, or hardening.  |
/// | `Testing`      | `"testing"`    | Test-writing, coverage improvement.      |
/// | `Maintenance`  | `"maintenance"`| Refactors, dependency updates, clean-up. |
/// | `Design`       | `"design"`     | UI/UX design work.                       |
/// | `Research`     | `"research"`   | Investigation, analysis, or PoC work.    |
/// | `Other`        | `"other"`      | Catch-all for tasks that fit no other    |
/// |                |                | category.                                |
///
/// Callers supply a `TaskCategory` value; the contract rejects unrecognised
/// variants at compile time (the enum is exhaustive) and surfaces the slug in
/// events.
#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum TaskCategory {
    /// Defect fixes in existing code or systems. Slug: `"bug_fix"`.
    BugFix = 0,
    /// New feature development. Slug: `"feature"`.
    Feature = 1,
    /// Documentation writing or improvement. Slug: `"docs"`.
    Documentation = 2,
    /// Security audits, patches, or hardening. Slug: `"security"`.
    Security = 3,
    /// Test-writing and coverage improvement. Slug: `"testing"`.
    Testing = 4,
    /// Refactors, dependency updates, and clean-up. Slug: `"maintenance"`.
    Maintenance = 5,
    /// UI/UX design work. Slug: `"design"`.
    Design = 6,
    /// Investigation, analysis, or proof-of-concept work. Slug: `"research"`.
    Research = 7,
    /// Catch-all for tasks that fit no other category. Slug: `"other"`.
    Other = 8,
}

/// Optional task category — a `#[contracttype]`-compatible wrapper for
/// `Option<TaskCategory>`.  Soroban's XDR codec cannot encode bare `Option<T>`
/// for custom types; this enum gives it a stable discriminant.
#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum OptTaskCategory {
    /// No category has been assigned.
    None = 0,
    /// A category has been assigned.
    Some(TaskCategory),
}
    /// Returns the canonical slug string for this category.
    ///
    /// Slugs are stable identifiers surfaced in `TaskCategoryAssigned` events
    /// and in `get_task_category`.  Off-chain consumers should index on the
    /// slug, not the discriminant integer.
    pub fn slug(self) -> &'static str {
        match self {
            TaskCategory::BugFix => "bug_fix",
            TaskCategory::Feature => "feature",
            TaskCategory::Documentation => "docs",
            TaskCategory::Security => "security",
            TaskCategory::Testing => "testing",
            TaskCategory::Maintenance => "maintenance",
            TaskCategory::Design => "design",
            TaskCategory::Research => "research",
            TaskCategory::Other => "other",
        }
    }
}
