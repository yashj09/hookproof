# AI usage

This project was built with AI coding agents under human direction. This file is kept current during the event.

- **Orchestration:** Claude (Opus, later Fable) wrote the spec, the shared interfaces and each lane brief, reviewed every diff, ran the tests, and made every commit.
- **Implementation:** OpenAI Codex (`gpt-6.2-sol`, high reasoning) wrote most of the code from the lane briefs in `specs/`. Where Codex declined a task, Claude Fable (medium effort) implemented it from the same brief: the hook scanner and sender pre-screen (lanes A, A2, A3). The orchestrator fixed small review findings directly (a fuzz-test fee bound, the Base block-time window, the swap preview's verdict rule).
- **Human (Yash):** chose the idea and its direction (privacy and post-quantum alternatives were explored and rejected first), set scope and sponsors, decided testnet over mainnet, chose the visual direction for the redesign, supplied and funded the test wallet, and reviewed progress at each step. _Yash: edit this line so it says what you did in your own words._
- **Specs and prompts:** the spec and every lane brief are committed in `specs/`. The idea came out of a documented ideation run during the event (Sat 5 Dec 2026).
