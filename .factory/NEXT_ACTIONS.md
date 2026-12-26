# Next actions (highest value first)

1. **Fix what the reference application showed (#82).** #160 (usage limits), #166 (planning mode), #164 (tests of merged results), #161 (reviews that converge) and #165 (owner decisions) are fixed. Next #163 (image scans) and #162 (services in gates).
2. **Optional: one signed-in run of Claude Code in the agent container (from #45, closed):** `npm run agent:image`, set `FACTORY_AGENT_SANDBOX=container`, sign both in with the commands `factory doctor` prints, then run one small task. When it works, make it the default.
3. **M9** (#13): evaluation, comparison of prompts and skills, and improvement from outcomes.
4. **M10** (#33).

Smaller follow-ups: limits per provider and priorities in scheduling; updates for package managers other than npm; resolving merge conflicts on the code host.

## How to resume

```bash
docker compose up -d db && npx prisma migrate deploy && npm test   # npm run test:e2e for the dashboard
npm run api & ./apps/cli/bin/factory.mjs doctor
```
