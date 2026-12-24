# 📮 Dead-Letter Isolation & Operator Remediation

This document details persistent dead-letter queue storage and operator remediation.

---

## 1. Overview & Non-blocking Guarantee

When a notification fails delivery and exhausts its maximum retry quota, it is immediately moved out of the active dispatch loop into the persistent `dead_letter_queue` table. This prevents poison-pill payloads or persistently failing endpoints from causing head-of-line blocking for other notifications.

---

## 2. DLQ Record Schema

| Field | Type | Description |
|---|---|---|
| `id` | `number` | Unique dead-letter queue identifier |
| `originalNotificationId` | `number` | Foreign key linking to the source notification |
| `notificationType` | `string` | Target transport (`discord`, `email`, `webhook`, or `sms`) |
| `targetRecipient` | `string` | Target recipient address |
| `payload` | `string` | Original serialized notification payload |
| `failureReason` | `string` | Final failure reason |
| `errorDetails` | `string` | Serialized error details |
| `retryCount` | `number` | Number of retries recorded for the entry |
| `lastRetriedAt` | `string` | Most recent manual reprocessing timestamp |
| `retryHistory` | `array` | Persisted execution attempts from `notification_execution_log` |

---

## 3. Operator Remediation

* **Inspection**: `GET /api/notifications/dead-letter` lists persisted entries and their retry history.
* **Reprocessing**: `POST /api/notifications/dead-letter/:id/retry` resets the original notification to pending so the scheduler can deliver it again.

Both endpoints require `X-API-Key` when API keys are configured. Reprocessing updates the original notification and the dead-letter entry atomically.
