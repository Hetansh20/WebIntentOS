# Intent Workspace

The `/app/intent` route is the primary natural-language operating interface.

It submits objectives to the real intent API, renders the interpreted intent and persisted plan, connects React Flow nodes to plan steps, presents actual approval previews, and surfaces clarification, execution, recovery and verification state.

The frontend uses allowlisted React components and never renders model-generated HTML or executable components.
