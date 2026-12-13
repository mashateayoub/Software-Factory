# The image agent CLIs run in when FACTORY_AGENT_SANDBOX=container (ADR 0026). It holds the two CLIs and
# what their own sandboxes need. No credential is ever built into it.
FROM node:22-bookworm
ARG CODEX_VERSION=0.177.4
ARG CLAUDE_CODE_VERSION=2.1.346
RUN apt-get update \
  && apt-get install -y --no-install-recommends bubblewrap socat ripgrep \
  && rm -rf /var/lib/apt/lists/*
RUN npm install -g --no-audit --no-fund \
    "@openai/codex@${CODEX_VERSION}" "@anthropic-ai/claude-code@${CLAUDE_CODE_VERSION}"
LABEL software-factory=agent
