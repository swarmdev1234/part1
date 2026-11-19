# SwarmDev Core Backend (`swarmdev-core`)

> **Part 01 of SwarmDev** — Autonomous Software Engineering Platform  
> Core Backend, GitHub App Integration, and BullMQ Command Dispatcher

---

## 1. What is SwarmDev?

**SwarmDev** is an autonomous software engineering platform that allows engineering teams and developers to connect their GitHub repositories, assign software development tasks to autonomous AI coding agents, and monitor those agents as they inspect repositories, make code modifications, run test suites, and generate GitHub pull requests.

The platform is designed around four independently developed, loosely coupled modules:

1. **`swarmdev-core`** *(This repository)* — Core Backend, GitHub App integration, and BullMQ command queue producer.
2. **`swarmdev-aol`** — Agent Orchestration Layer (AOL) managing agent execution in isolated runtime containers/jobs.
3. **`swarmdev-monitoring`** — Real-time agent event ingestion, logs streaming, telemetry, and execution monitoring.
4. **`swarmdev-app`** — Backend for Frontend (BFF) and Web UI application.

---

## 2. Architectural Responsibilities of `swarmdev-core`

`swarmdev-core` is the central source of truth for workspace records, repository installations, and execution dispatching.

### What `swarmdev-core` Does:
- **GitHub App Integration**: Authenticates as a GitHub App using Octokit, handles installation lifecycles, and generates short-lived, repository-scoped installation tokens.
- **GitHub Webhook Reception**: Verifies HMAC SHA-256 signatures (`X-Hub-Signature-256`) using raw request bodies, deduplicates delivery GUIDs, and processes events asynchronously.
- **User Identity Synchronization**: Provides an authenticated interface for the BFF to synchronize verified GitHub user identities into internal user profiles.
- **Project & Repository Management**: Manages project workspaces, project-repository associations, and enforces project-level access control.
- **Agent Command Dispatch**: Generates unique `agentId`, `executionId`, `commandId`, and `correlationId`, persists execution records in MongoDB, and dispatches versioned `CREATE_AGENT` and `CANCEL_AGENT` commands to BullMQ queue `agent.commands.v1`.
- **Scoped Credential Issuance**: Exposes an authenticated internal endpoint (`/internal/v1/github/installation-token`) exclusively for the AOL to obtain scoped GitHub access tokens on-demand.
- **Status Lifecycle Synchronization**: Exposes an authenticated internal endpoint (`/internal/v1/agent-events/status`) for the Monitoring service to submit validated lifecycle state transitions.
- **Audit Logging**: Persists audit logs for security-relevant operations (credential issuance, project modifications, cancellations).

### What `swarmdev-core` Does NOT Do:
- Run coding agents or spawn containers/Kubernetes jobs (owned by `swarmdev-aol`).
- Ingest real-time agent log streams or manage dashboard websockets (owned by `swarmdev-monitoring`).
- Host the user frontend UI or perform human OAuth login redirects (owned by `swarmdev-app`).
- Store agent API keys, GitHub private keys, or plaintext installation tokens in the database or queue messages.

---

## 3. Technology Stack

| Component | Technology | Purpose |
|---|---|---|
| Runtime | Node.js 22 LTS | Fast, modern JavaScript/TypeScript runtime |
| Language | TypeScript 5 (Strict Mode) | Type safety, strict compilation, domain contracts |
| HTTP Framework | Fastify 5 | High performance, plugin architecture, schema validation |
| Database | MongoDB 7 | Primary persistence for users, projects, repos, executions |
| Queue / Transport | Redis 7 + BullMQ 5 | Asynchronous command queue, retries, backoff, DLQ |
| Schema Validation | Zod | Runtime validation for APIs, queues, and environment |
| GitHub Client | Octokit (`@octokit/auth-app`, `@octokit/rest`) | GitHub App authentication and API interactions |
| Documentation | OpenAPI 3.0 / Swagger UI (`@fastify/swagger`) | Interactive API documentation at `/docs` |
| Testing | Vitest 3 | Fast unit, integration, and security test suite |
| Containerization | Docker & Docker Compose | Multi-stage production image and local orchestration |

---

## 4. High-Level Architecture Diagram

```
                 GITHUB APP
                     │
      GitHub Webhooks│ (X-Hub-Signature-256)
                     ▼
             SWARMDEV CORE BACKEND
          (Fastify + Zod + MongoDB)
           │                   │
           │ BullMQ Producer   │ Scoped Token Issuance
           ▼                   ▼
    agent.commands.v1    POST /internal/v1/github/installation-token
           │                   ▲
           │                   │
           ▼                   │
    SWARMDEV AOL ──────────────┘
    (Agent Orchestrator)
           │
           │ Lifecycle Updates
           ▼
    SWARMDEV MONITORING
           │
           │ POST /internal/v1/agent-events/status
           ▼
    SWARMDEV CORE BACKEND
```

---

## 5. Prerequisites

- **Node.js**: `>= 20.0.0` (Recommended: Node.js 22 LTS)
- **npm**: `>= 10.0.0`
- **Docker & Docker Compose**: Optional for local containerized environment.

---

## 6. Quick Start & Local Setup

### Option A: Local Development (Standalone with Built-in Mock Mode)

1. **Clone the repository and install dependencies**:
   ```bash
   git clone <repo-url> swarmdev-core
   cd swarmdev-core
   npm install
   ```

2. **Configure environment**:
   ```bash
   cp .env.example .env
   ```
   *Note: In development mode, `GITHUB_MOCK_MODE=true` is automatically enabled if GitHub App credentials are not provided. This allows full testing and development without registering a real GitHub App.*

3. **Start MongoDB and Redis**:
   If running MongoDB and Redis locally on default ports (`27017` and `6379`), ensure the services are running. Alternatively, start them with Docker:
   ```bash
   docker run -d --name swarm-mongo -p 27017:27017 mongo:7.0
   docker run -d --name swarm-redis -p 6379:6379 redis:7-alpine
   ```

4. **Run in development mode**:
   ```bash
   npm run dev
   ```
   The server will start at `http://localhost:3000`.

5. **Access OpenAPI / Swagger Documentation**:
   Open [http://localhost:3000/docs](http://localhost:3000/docs) in your browser.

---

### Option B: Running with Docker Compose

To start the entire stack (Core Backend + MongoDB + Redis) in Docker:

```bash
docker compose up --build
```

The Core Backend will automatically wait for MongoDB and Redis health checks before starting up and listening on port `3000`.

To stop the services:
```bash
docker compose down
```

---

## 7. Running Automated Tests

The test suite runs with Vitest. It includes isolated in-memory database and queue test harnesses, allowing all unit, integration, and security tests to run deterministically and fast without external dependencies:

```bash
# Run all tests once
npm run test

# Run tests in watch mode
npm run test:watch

# Run TypeScript compiler check
npm run typecheck

# Build production assets
npm run build
```

---

## 8. API Endpoints Overview

| Method | Endpoint | Description | Auth Required |
|---|---|---|---|
| `GET` | `/health` | System health and dependency status | None |
| `GET` | `/health/live` | Liveness probe for orchestrators | None |
| `GET` | `/health/ready` | Readiness probe (MongoDB + Redis) | None |
| `POST` | `/webhooks/github` | GitHub Webhook receiver (raw HMAC SHA-256) | Signature |
| `POST` | `/internal/v1/users/sync` | Sync verified user identity from BFF | `X-Service-Token` (BFF) |
| `GET` | `/api/v1/projects` | List projects for authenticated user | BFF + `X-User-Id` |
| `POST` | `/api/v1/projects` | Create a new project workspace | BFF + `X-User-Id` |
| `GET` | `/api/v1/projects/:projectId` | Get project details | BFF + `X-User-Id` |
| `PATCH` | `/api/v1/projects/:projectId` | Update project (owner only) | BFF + `X-User-Id` |
| `DELETE` | `/api/v1/projects/:projectId` | Delete project (owner only) | BFF + `X-User-Id` |
| `GET` | `/api/v1/installations` | List GitHub App installations | BFF + `X-User-Id` |
| `GET` | `/api/v1/github/repositories` | List accessible repositories | BFF + `X-User-Id` |
| `POST` | `/api/v1/projects/:projectId/repositories` | Associate repository with project | BFF + `X-User-Id` |
| `GET` | `/api/v1/projects/:projectId/repositories` | List repositories in project | BFF + `X-User-Id` |
| `DELETE` | `/api/v1/projects/:projectId/repositories/:repoId` | Disassociate repository | BFF + `X-User-Id` |
| `POST` | `/api/v1/projects/:projectId/agents` | Create agent execution & dispatch command | BFF + `X-User-Id` |
| `GET` | `/api/v1/projects/:projectId/agents` | List agent executions for project | BFF + `X-User-Id` |
| `GET` | `/api/v1/agents/:agentId` | Get agent execution details | BFF + `X-User-Id` |
| `POST` | `/api/v1/agents/:agentId/cancel` | Request cancellation of execution | BFF + `X-User-Id` |
| `POST` | `/internal/v1/github/installation-token` | Issue scoped GitHub token for AOL | `X-Service-Token` (AOL) |
| `POST` | `/internal/v1/agent-events/status` | Ingest validated status update from Monitoring | `X-Service-Token` (Monitoring) |

*For complete request schemas, response schemas, and interactive testing, visit `/docs`.*

---

## 9. Security & Access Control

1. **Service-to-Service Isolation**: Internal endpoints require distinct secret tokens (`BFF_SERVICE_TOKEN`, `AOL_SERVICE_TOKEN`, `MONITORING_SERVICE_TOKEN`). Services cannot access endpoints intended for other services.
2. **User Context Validation**: Requests made on behalf of users must provide `X-User-Id`. The backend verifies the user exists and enforces project ownership / membership rules.
3. **No Secret Propagation**: BullMQ messages contain **zero** secrets. Tokens and credentials are never stored in plaintext or placed in queue payloads.
4. **Scoped Tokens**: AOL is issued GitHub tokens scoped strictly to the specific repository required for the active execution run.
5. **HMAC Webhook Verification**: All GitHub webhooks are verified using timing-safe comparisons against the raw payload and `GITHUB_WEBHOOK_SECRET`.
6. **Automatic Log Redaction**: Sensitive attributes such as `token`, `secret`, `privateKey`, and authorization headers are censored in structured logs.

---

## 10. Troubleshooting

- **Redis or MongoDB Connection Errors on Startup**:
  Ensure MongoDB and Redis containers or daemons are running and accessible on the hosts and ports specified in `.env`.
- **GitHub API in Development / Demo Mode**:
  If real GitHub App credentials are not yet configured, leave `GITHUB_APP_ID` empty; `swarmdev-core` will automatically operate in mock mode with sample repositories and mock tokens.
- **Webhook 401 Invalid Signature**:
  Verify that the webhook secret configured in the GitHub App matches `GITHUB_WEBHOOK_SECRET` in `.env`.
#   p a r t 1  
 