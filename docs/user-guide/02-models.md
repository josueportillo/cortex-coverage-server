# AI models

You pick the model for each assessment from the models this server can use. The app never switches models or
providers by itself: a failed rule is marked as an error and you can retry it with another model or effort.

![Model and effort on the new-assessment form](images/model-picker-self-hosted.png)

1. **Model.** Only models whose provider has a working key appear, plus local models and model IDs an admin added in Settings.
2. **Effort.** Mapped to each vendor's own reasoning setting. Local models run with the settings of their own server, so the effort list says so.

| Provider      | Models offered                                                                          | Key                                                     |
| ------------- | --------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| Anthropic     | Claude Sonnet 5.5 (default when an Anthropic key exists), Opus 5.5, Haiku 5.5           | Entered at setup or in Settings, or `ANTHROPIC_API_KEY` |
| OpenAI        | GPT-6.2 Sol, GPT-6.3 Astra, GPT-6 Luna                                                  | Setup or Settings, or `OPENAI_API_KEY`                  |
| Google Gemini | Gemini 4 Neon, Carbon, Hydrogen                                                         | Setup or Settings, or `GEMINI_API_KEY`                  |
| DeepSeek      | DeepSeek Flash, DeepSeek V4 Pro                                                         | Setup or Settings, or `DEEPSEEK_API_KEY`                |
| Local models  | Any model behind an OpenAI-compatible API (Ollama, LM Studio, vLLM, llama.cpp, LocalAI) | Optional, per model                                     |

The catalog lives in `server/src/catalog.ts`; an admin can offer any other model ID of a configured provider from
Settings. Small local models are much weaker at this task: expect more errors and wrong verdicts, and give the model
a large context window (adjudication prompts run to about 30,000 characters).

## How the model is called

![How the server calls the models](images/model-calls-self-hosted.png)

- **One function, one adapter per vendor.** Every call returns text, JSON and token usage; adapters use each vendor's
  official SDK and turn on JSON mode where it exists. The page never sees a provider name or a key.
- **Calls are jobs.** The page starts a call and polls it, so calls that take minutes never hold a request open
  through a proxy or load balancer. Jobs live in the database, so any instance can answer a poll; stopping a run
  cancels its calls. `CCA_CONCURRENCY` (default 4) limits calls at once per provider and instance;
  `CCA_MODEL_TIMEOUT_S` (default 900) limits one call.
- **Keys stay on the server.** Keys entered in the app are encrypted (AES-256-GCM) with the master key, which is never
  stored in the database. Keys set as environment variables are never stored and cannot be changed in the app.
- **Gateways and proxies.** `CCA_ANTHROPIC_BASE_URL` and the other `CCA_*_BASE_URL` variables send a provider's calls
  to a gateway; behind a corporate proxy set `HTTPS_PROXY` and `NODE_USE_ENV_PROXY=1`.
- **Local models** are called by the server too, so their address must work from the server (in Docker Compose, a model
  on the Docker host is `http://host.docker.internal:11434/v1` for Ollama).

---

[← How an assessment works](01-how-it-works.md) · [Contents](README.md) · [Setup, sign-in and settings →](03-getting-started.md)
