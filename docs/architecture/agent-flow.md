# Agent workflow

```mermaid
flowchart TD
  Begin([Start turn]) --> Prepare[prepare: initialize or record input]
  Prepare -->|start, answer, keypad, end| Calling[calling_agent]
  Prepare -->|customer message| Detail[detail_agent]
  Detail -->|question| RAG[knowledge_retrieval]
  Detail -->|structured extraction| Decision[decision_agent]
  Detail -->|recoverable provider error| Response[response]
  Detail -->|repeated extraction failure| Handoff[human_handoff]
  RAG -->|unsupported| Handoff
  Decision -->|urgent or unresolved| Handoff
  Handoff --> Response
  Calling --> Response
  RAG --> Response
  Decision --> Response
  Response -->|intermediate| Persist[Commit revision and transcript]
  Response -->|terminal plan| Commit[Recheck and commit scheduling, call and handoff]
  Commit --> Snapshot[Return terminal call and workspace]
```

Each REST action or accepted utterance invokes a graph turn with the unique call ID as its thread ID. SQL restores the previous call, validated details and clarification count. A human handoff ends the simulated call and creates a durable case. The operator adds notes or resolves the case via REST. The case does not resume or replay the completed booking transaction.
