# Next actions (highest value first)

1. **Build the reference application with the factory (#82).** Live providers, small specifications, a record of every point where a person had to step in.
2. **One signed-in run of both CLIs in the agent container (#45):** `npm run agent:image`, set `FACTORY_AGENT_SANDBOX=container`, sign both in with the commands `factory doctor` prints, then run one small task. When it works, make it the default.
3. **M9** (#13): evaluation, comparison of prompts and skills, and improvement from outcomes.
4. **M10** (#33).

Smaller follow-ups: limits per provider and priorities in scheduling; updates for package managers other than npm; resolving merge conflicts on the code host.

## How to resume

```bash
docker compose up -d db && npx prisma migrate deploy && npm test   # npm run test:e2e for the dashboard
npm run api & ./apps/cli/bin/factory.mjs doctor
```
