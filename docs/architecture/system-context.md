# System context

```mermaid
flowchart TB
  admin([Fleet administrator]) --> RS
  disp([Dispatcher]) --> RS
  drv([Driver]) --> RS
  wh([Warehouse operator]) --> RS
  cust([Customer]) --> RS
  RS[RouteSphere]
  RS --> OSM[OpenStreetMap tiles<br/>browser only, free]
  RS --> LLM[Optional OpenAI-compatible model<br/>Groq/OpenRouter free tier or Ollama]
  RS --> NOTIF[Email/SMS provider<br/>MOCK]
  RS --> GEO[Geocoder<br/>MOCK]
  RS --> LABEL[Label/carrier API<br/>MOCK]
  GPS[GPS devices / simulator] --> RS
```

| Actor | Main jobs |
|---|---|
| Fleet administrator | Fleet, drivers, maintenance, users/roles, feature flags, incidents, knowledge base |
| Dispatcher | Shipments, dispatch board, route planning, live tracking, AI copilot, agent approvals |
| Driver | Own trip, start delivery, proof of delivery, failed attempts, GPS |
| Warehouse operator | Intake/sort/load scans, dispatch preparation queue |
| Customer | Create shipment requests, track own shipments (coarse location, ETA), notifications |

External integrations that are mocked are labelled `isMock` / `provider` in API responses and in the UI.
