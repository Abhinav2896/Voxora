# Voxora Voice Agent

Voxora provides AI-powered voice assistance and intelligent service operations. This frontend demo helps an operator confirm tomorrow's appliance repair visits, watch simulated agent decisions, review call history and manage scheduling exceptions.

Developed as part of the Shramii AI/ML Internship Assignment.

## Run locally

Use Node.js 22.13+ (Node 24 LTS recommended) and pnpm. From the frontend directory:

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Open http://localhost:3000. The Next.js App Router frontend uses React, strict TypeScript, Tailwind CSS, Lucide and locally bundled Inter.

```sh
pnpm test
pnpm typecheck
pnpm lint
pnpm build
pnpm start
```

Copy `.env.example` to `.env.local` to override defaults. Restart development or rebuild production after changing public configuration.

| Variable | Default |
| --- | --- |
| `NEXT_PUBLIC_USE_MOCKS` | `true` |
| `NEXT_PUBLIC_API_BASE_URL` | `http://localhost:8000` |
| `NEXT_PUBLIC_WS_BASE_URL` | `ws://localhost:8000` |

Mock mode works independently of FastAPI. Disabling mocks connects to the configured Voxora FastAPI workspace API and shows a retryable connection error when unavailable. Put all provider and database credentials in FastAPI.

## Routes

| URL | Screen |
| --- | --- |
| `/` | Operations Overview |
| `/appointments` | Appointments |
| `/call-simulator` | AI Call Simulator |
| `/schedule` | Technician Schedule |
| `/call-logs` | Call Logs |

Use `/call-simulator?appointmentId=APT-1002` to open a specific appointment. An unknown ID opens the default eligible appointment when available. Appointment details and call history also link to their relevant views.

## Demo

- **Fresh Demo** restores 10 pending visits, three technicians, four waiting-list entries and zero calls. **Populated Demo** restores example outcomes and review cases.
- Start a campaign from Overview or select one customer from Appointments. Press 1 to confirm, 2 to cancel or 3 to reschedule. Demo Scenarios includes all eight assignment cases. Text Mode accepts free input and the simulated agent recognizes selected English, Hindi and Hinglish patterns.
- A cancellation or reschedule can allocate the released slot to the first waiting customer who matches the slot and technician skills. Initial vacant slots are left available. Disconnected attempts remain eligible for follow-up and appear in the call log.
- Completed demo records persist locally, including operator notes and customer opt-outs. Existing pre-rename snapshots are imported on first load. Mock visits roll forward to the next calendar day at midnight in Asia/Kolkata. Use one tab for editing.
- Browser speech synthesis reads simulated replies when supported. Microphone preview needs HTTPS or localhost and browser permission. Backend mode supports configured Gemini and Sarvam through FastAPI. Calling remains simulated.

## Source

`src/app` owns routing and metadata, `src/features` owns the five screens, `src/components` holds shared interface and voice controls, and `src/styles` holds existing design tokens and responsive styling. `src/store` and `src/hooks` manage browser state and audio lifecycle. `src/services`, `src/mocks`, `src/types` and `src/config` define the frontend integration boundaries. Static artwork lives in `public`.

See [Backend integration](BACKEND_INTEGRATION.md) for the implemented REST and WebSocket contracts. PostgreSQL stores transactional booking and schedule records, and MongoDB holds the audit projection.
