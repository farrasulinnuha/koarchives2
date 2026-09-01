# KoArchives AI Orchestrator

`koarchives-ai-flow.json` is an importable Langflow flow for the AI features in
KoArchives v2. It keeps the website, login, role permissions, archive, and quota
logic in the existing app; Langflow owns the model orchestration.

## Flow

```mermaid
flowchart LR
  A[Chat Input<br/>JSON request] --> C[Language Model]
  B[KoArchives<br/>system prompt] --> C
  C --> D[Chat Output<br/>JSON string]
```

The request passed through `input_value` is a JSON string:

```json
{
  "tugas": "outline",
  "materi": "Paste source material here"
}
```

Supported tasks are `outline`, `kuis`, `kuisDari`, `bahasSoal`, `rapikan`,
`klarifikasi`, `ocr` (text input), and `cek`.

## Import and configure

1. In Langflow, upload `koarchives-ai-flow.json`.
2. Choose a configured provider/model in the **Language Model** node.
3. Keep **Temperature** at `0`, **Stream** off, and the endpoint name
   `koarchives-ai`.
4. Test the example request in the Playground.
5. Put the Langflow URL, flow ID/endpoint name, and Langflow API key in Vercel
   using the names shown in `.env.example`.

| Vercel variable | Value |
|---|---|
| `LANGFLOW_URL` | Langflow server URL without a trailing slash |
| `LANGFLOW_FLOW_ID` | `koarchives-ai` or the imported flow UUID |
| `LANGFLOW_API_KEY` | Langflow API key, stored only in Vercel |
| `BATAS_AI_HARIAN` | Optional per-account daily limit; default `30` |

The existing frontend continues to call `/api/claude`. When `LANGFLOW_URL` is
present, that compatibility entrypoint routes text tasks to `/api/langflow`.
No edit to the large single-file frontend is required.

The Chat Input and Chat Output nodes have message storage disabled. Do not add
real API keys to the exported flow; keep them in Langflow's provider settings
and keep `LANGFLOW_API_KEY` in Vercel.

## Compatibility boundary

The Langflow run path is text-first. The existing browser already converts
DOCX/PPTX into text. Image/PDF OCR and remote URL ingestion can use the legacy
provider endpoint as an optional fallback; the proxy returns a clear 415 error
when those inputs are sent without a configured fallback.

Set `LANGFLOW_LEGACY_FALLBACK=false` to disable the fallback. Rebuild the
checked-in flow with `npm run langflow:build`, and run proxy/schema tests with
`npm test`.
