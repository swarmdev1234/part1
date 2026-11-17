# SwarmDev Platform Integration Contract

> **Document Version**: 1.0.0  
> **Status**: Approved & Stable  
> **Target Audience**: Engineers building `swarmdev-aol`, `swarmdev-monitoring`, and `swarmdev-app` (BFF).

This document establishes the binding integration contracts for communication with **`swarmdev-core`**. Adherence to these contracts ensures that the independent services integrate without architectural refactoring.

---

## 1. System Overview & Component Boundaries

```
┌────────────────────────────────────────────────────────┐
│                   SWARMDEV PLATFORM                    │
├─────────────────┬────────────────────┬─────────────────┤
│ Module          │ Responsibility     │ Data Ownership  │
├─────────────────┼────────────────────┼─────────────────┤
│ swarmdev-core   │ Workspaces, Repos, │ MongoDB         │
│                 │ Installations,     │ agent.commands  │
│                 │ Command Queue      │                 │
├─────────────────┼────────────────────┼─────────────────┤
│ swarmdev-aol    │ Agent Provisioning,│ Kubernetes Jobs │
│                 │ Task Orchestration │ Scoped Tokens   │
├─────────────────┼────────────────────┼─────────────────┤
│ swarmdev-monitoring │ Logs, Telemetry,│ Event Stream,   │
│                 │ Real-time Events   │ agent.events    │
├─────────────────┼────────────────────┼─────────────────┤
│ swarmdev-app    │ Frontend UI, OAuth,│ User Sessions,  │
│ (BFF)           │ User Authorization │ HTTP Cookies    │
└─────────────────┴────────────────────┴─────────────────┘
```

---

## 2. Integration: Core Backend ➔ AOL (Agent Orchestration Layer)

### 2.1 Command Queue: `agent.commands.v1`

- **Transport**: BullMQ / Redis
- **Queue Name**: `agent.commands.v1`
- **Dead-letter Queue**: `agent.dead-letter.v1`
- **Producer**: `swarmdev-core`
- **Consumer**: `swarmdev-aol`
- **Deduplication**: `jobId` is set to `commandId` (deterministic deduplication).

#### Message Contract: `CREATE_AGENT`

When an execution is requested, `swarmdev-core` publishes a `CREATE_AGENT` command:

```json
{
  "schemaVersion": 1,
  "commandId": "cmd_a1b2c3d4e5f6",
  "correlationId": "corr_9z8y7x6w5v4u",
  "commandType": "CREATE_AGENT",
  "agentId": "agent_0123456789ab",
  "executionId": "exec_fedcba987654",
  "projectId": "proj_112233445566",
  "requestedBy": "user_998877665544",
  "repository": {
    "repositoryId": "repo_aabbccddeeff",
    "owner": "example-org",
    "name": "sample-repo",
    "fullName": "example-org/sample-repo",
    "defaultBranch": "main",
    "installationId": 123456
  },
  "task": {
    "type": "GITHUB_ISSUE",
    "issueNumber": 42,
    "description": "Fix bug in authentication middleware when token expires"
  },
  "git": {
    "baseBranch": "main",
    "targetBranch": "swarmdev/agent_0123456789ab"
  },
  "agentConfig": {
    "provider": "anthropic",
    "model": "claude-3-7-sonnet"
  },
  "execution": {
    "timeoutSeconds": 1800,
    "cpuLimit": "1",
    "memoryLimit": "2Gi",
    "additionalInstructions": "Run test suite after code edits"
  },
  "createdAt": "2026-11-17T00:00:00.000Z"
}
```

#### Message Contract: `CANCEL_AGENT`

When a user requests cancellation, `swarmdev-core` publishes a `CANCEL_AGENT` command:

```json
{
  "schemaVersion": 1,
  "commandId": "cmd_cancel_9876",
  "correlationId": "corr_cancel_5432",
  "commandType": "CANCEL_AGENT",
  "agentId": "agent_0123456789ab",
  "executionId": "exec_fedcba987654",
  "projectId": "proj_112233445566",
  "requestedBy": "user_998877665544",
  "reason": "User cancelled execution via dashboard",
  "createdAt": "2026-11-17T00:05:00.000Z"
}
```

#### Critical Rules for AOL:
1. **Zero Secrets in Messages**: Commands never contain tokens or passwords. AOL must fetch credentials from `swarmdev-core`.
2. **Idempotent Job Processing**: Always handle potential duplicate deliveries gracefully using `commandId`.
3. **Cancellation Handling**: Upon receiving `CANCEL_AGENT`, AOL must terminate the corresponding container or Kubernetes Job and notify `swarmdev-monitoring`.

---

### 2.2 Scoped GitHub Credential Issuance API

AOL calls this endpoint when preparing the agent container workspace to clone code, push branches, and open pull requests.

- **Method**: `POST`
- **URL**: `/internal/v1/github/installation-token`
- **Authentication Header**: `X-Service-Token: <AOL_SERVICE_TOKEN>`

#### Request:
```json
{
  "installationId": 123456,
  "repositoryId": "repo_aabbccddeeff",
  "executionId": "exec_fedcba987654"
}
```

#### Response (`200 OK`):
```json
{
  "token": "ghs_16C7e42F292c6912E7710c838347Ae178B4a",
  "expiresAt": "2026-11-17T01:00:00.000Z"
}
```

#### Security Enforcements:
- The token is strictly scoped to the repository assigned to the execution.
- If the execution has already reached a terminal state (`COMPLETED`, `FAILED`, `CANCELLED`), token issuance is rejected.
- Tokens expire in 60 minutes.

---

## 3. Integration: Monitoring ➔ Core Backend

The Monitoring service is responsible for telemetry, metrics, and log streaming. When the state of an agent execution changes, the Monitoring service reports verified state transitions to `swarmdev-core`.

- **Method**: `POST`
- **URL**: `/internal/v1/agent-events/status`
- **Authentication Header**: `X-Service-Token: <MONITORING_SERVICE_TOKEN>`

#### Request Payload:
```json
{
  "eventId": "evt_00112233",
  "agentId": "agent_0123456789ab",
  "executionId": "exec_fedcba987654",
  "correlationId": "corr_9z8y7x6w5v4u",
  "status": "RUNNING",
  "timestamp": "2026-11-17T00:02:15.000Z",
  "pullRequestUrl": "https://github.com/example-org/sample-repo/pull/15",
  "pullRequestNumber": 15,
  "branchName": "swarmdev/agent_0123456789ab",
  "commitSha": "9f837782f132714506b3a0f3ff125300aa4b",
  "failureReason": null,
  "metadata": {
    "podName": "agent-worker-exec-fedcba987654",
    "nodeName": "node-pool-1"
  }
}
```

#### Response (`200 OK`):
```json
{
  "success": true,
  "agentId": "agent_0123456789ab",
  "executionId": "exec_fedcba987654",
  "status": "RUNNING"
}
```

---

### 3.1 Execution Lifecycle State Machine

The platform enforces the following strict state machine:

```
                    ┌───────────┐
                    │  CREATED  │
                    └─────┬─────┘
                          │
                          ▼
                    ┌───────────┐
         ┌─────────►│  QUEUED   │──────────┐
         │          └─────┬─────┘          │
         │                │                │
         │                ▼                │
         │          ┌───────────┐          │
         │          │PROVISIONING          │
         │          └─────┬─────┘          │
         │                │                │
         │                ▼                │
         │          ┌───────────┐          │
         │          │ STARTING  │          │
         │          └─────┬─────┘          │
         │                │                │
         │                ▼                │
         │          ┌───────────┐          │
         │          │  RUNNING  │          │
         │          └─────┬─────┘          │
         │                │                │
         │       ┌────────┴────────┐       │
         │       ▼                 ▼       ▼
   ┌───────────┐ ┌───────────┐ ┌───────────┐ ┌───────────┐
   │ COMPLETED │ │  FAILED   │ │ CANCELLED │ │ TIMED_OUT │
   └───────────┘ └───────────┘ └───────────┘ └───────────┘
               ▲                                         ▲
               └────────── TERMINAL STATES ──────────────┘
```

#### Allowed Transitions:
| From State | Allowed Next States |
|---|---|
| `CREATED` | `QUEUED`, `FAILED`, `CANCELLED` |
| `QUEUED` | `PROVISIONING`, `FAILED`, `CANCELLED` |
| `PROVISIONING` | `STARTING`, `FAILED`, `CANCELLED`, `TIMED_OUT` |
| `STARTING` | `RUNNING`, `FAILED`, `CANCELLED`, `TIMED_OUT` |
| `RUNNING` | `COMPLETED`, `FAILED`, `CANCELLED`, `TIMED_OUT` |
| `COMPLETED` | *(None — Terminal State)* |
| `FAILED` | *(None — Terminal State)* |
| `CANCELLED` | *(None — Terminal State)* |
| `TIMED_OUT` | *(None — Terminal State)* |

*Note: Self-transitions (e.g., `RUNNING` ➔ `RUNNING`) are accepted as idempotent no-ops.*

---

## 4. Integration: BFF (`swarmdev-app`) ➔ Core Backend

The BFF handles user authentication (GitHub OAuth) and sessions with the browser. All BFF calls to `swarmdev-core` must carry authentication headers.

### 4.1 Authentication Headers
All user-scoped requests from the BFF to `swarmdev-core` must include:
1. `X-Service-Token`: Must match `BFF_SERVICE_TOKEN`.
2. `X-User-Id`: The user's internal ID (`user_...`) or numeric GitHub user ID.

### 4.2 User Identity Synchronization: `POST /internal/v1/users/sync`
When a user logs into SwarmDev via GitHub OAuth, the BFF calls this endpoint to ensure the user record exists:

```json
POST /internal/v1/users/sync
Headers:
  x-service-token: <BFF_SERVICE_TOKEN>
Body:
{
  "githubId": 583231,
  "githubUsername": "octocat",
  "displayName": "The Octocat",
  "avatarUrl": "https://avatars.githubusercontent.com/u/583231",
  "email": "octocat@github.com"
}
```

Response (`200 OK`):
```json
{
  "user": {
    "_id": "user_a1b2c3d4e5f6",
    "githubId": 583231,
    "githubUsername": "octocat",
    "displayName": "The Octocat",
    "avatarUrl": "https://avatars.githubusercontent.com/u/583231",
    "email": "octocat@github.com",
    "createdAt": "2026-11-17T00:00:00.000Z",
    "updatedAt": "2026-11-17T00:00:00.000Z"
  }
}
```

---

### 4.3 Workspace Management APIs

#### Create Project
- `POST /api/v1/projects`
- **Body**: `{ "name": "Project Name", "description": "Optional description" }`
- **Response**: `201 Created`

#### Associate Repository with Project
- `POST /api/v1/projects/:projectId/repositories`
- **Body**: `{ "repositoryId": "repo_aabbccddeeff" }`
- **Response**: `201 Created`

#### Create Agent Execution
- `POST /api/v1/projects/:projectId/agents`
- **Body**:
  ```json
  {
    "repositoryId": "repo_aabbccddeeff",
    "task": {
      "type": "GITHUB_ISSUE",
      "issueNumber": 42,
      "description": "Fix login edge case"
    },
    "git": { "baseBranch": "main" },
    "agentConfig": { "provider": "anthropic", "model": "claude-3-7-sonnet" },
    "execution": { "timeoutSeconds": 1800, "cpuLimit": "1", "memoryLimit": "2Gi" }
  }
  ```
- **Response**: `202 Accepted` (`{ "agentId": "...", "executionId": "...", "status": "QUEUED" }`)

#### Cancel Agent Execution
- `POST /api/v1/agents/:agentId/cancel`
- **Body**: `{ "reason": "User requested abort" }`
- **Response**: `202 Accepted` (`{ "cancellationRequested": true }`)

---

## 5. Standard Error Response Format

All error responses from `swarmdev-core` follow this unified schema:

```json
{
  "statusCode": 403,
  "error": "Forbidden",
  "code": "AUTHORIZATION_ERROR",
  "message": "User does not have permission to access project proj_123",
  "correlationId": "corr_a9b8c7d6e5",
  "details": []
}
```

### Error Codes:
- `VALIDATION_ERROR` (400)
- `INVALID_STATE_TRANSITION` (400)
- `AUTHENTICATION_ERROR` (401)
- `AUTHORIZATION_ERROR` (403)
- `RESOURCE_NOT_FOUND` (404)
- `CONFLICT_ERROR` / `DUPLICATE_REQUEST` (409)
- `GITHUB_API_ERROR` (502)
- `QUEUE_ERROR` (500)
- `DATABASE_ERROR` (500)
- `INTERNAL_SERVER_ERROR` (500)

---

## 6. Resource Ownership Summary

| Resource | Primary Owner | Secondary Access |
|---|---|---|
| `users` | `swarmdev-core` | Read via BFF APIs |
| `projects` | `swarmdev-core` | Read/write via BFF APIs |
| `installations` | `swarmdev-core` | GitHub App Webhooks |
| `repositories` | `swarmdev-core` | Synced from GitHub App |
| `projectRepositories` | `swarmdev-core` | Managed via BFF APIs |
| `agentExecutions` | `swarmdev-core` | Updated via Monitoring events |
| `webhookDeliveries` | `swarmdev-core` | Webhook receiver |
| `auditLogs` | `swarmdev-core` | Internal security logging |
| Queue: `agent.commands.v1` | `swarmdev-core` (producer) | `swarmdev-aol` (consumer) |
| Queue: `agent.dead-letter.v1`| `swarmdev-core` | Platform administrators |
| Queue: `agent.events.v1` | `swarmdev-monitoring` | Monitoring workers |
