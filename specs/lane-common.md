# Rules for every lane

- Repo: /Users/yashj/dev/hackathons/dec-2026/ethglobal-agentic-markets/hookproof (git repo, branch main). Read specs/hookproof-v2.md and specs/interfaces.md first.
- Write only inside your lane's folder. Never touch another lane's folder or the specs.
- Do not commit, push, deploy, or send any transaction. Never create, read or print private keys. The orchestrator reviews your diff, runs your tests and commits.
- RPC: read `BASE_RPC_URL` from the repo-root `.env` if it exists (an Alchemy archive endpoint). If it does not exist yet, fall back to `https://base-rpc.publicnode.com` and keep every script working when the variable appears later. Make the RPC configurable; never hard-code a key.
- This is a hackathon built from scratch: write all project code fresh. Public libraries (v4-core, v4-periphery, forge-std, viem, Next.js, shadcn/ui) are fine.
- Code style: simple, small, typed. Comments only for a non-obvious why. No phase-narrating comments. Test assertions name what they prove.
- Prove it works: run your tests and scripts against the real chain or a fork and paste the actual output in your final report. "It compiles" is not done.
- Final report (your last message): what you built (files), how to run it, the real command output, what is unverified or broken, and anything the orchestrator must decide.
