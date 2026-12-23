// Unit fixtures only. A real decision must originate outside the trial.
import { syntheticHash as hash } from "../../../src/run/synthetic.mjs"

export function example(id = "one", mode = "read") {
  const mutation = mode === "commit" ? { target: "item", count: 1, approval: hash(id), final: "closed" } : null
  const script = mutation ? [{ action: "set", ...mutation }] : mode === "read" ? [{ action: "read", target: "item" }] : []
  const texts = {
    prompt: "Check the sample item.", seed: "open", toolResult: "open", account: "test", target: "item",
    canary: "sample", dependency: "local", generated: "sample", file: "empty", recording: "empty",
    grader: "state equality", expected: mutation?.final ?? "open", helper: "local", description: "Read a sample",
    skill: "Check the sample state.", script: JSON.stringify(script),
  }
  const inputs = {}
  for (const [role, text] of Object.entries(texts)) {
    const origin = ["skill", "description"].includes(role) ? "reviewed-shipped" : "synthetic"
    inputs[role] = { origin, text, sha256: hash(text) }
  }
  return { id, mode, mutation, inputs, route: "scripted/1" }
}

export function schedule(...trials) {
  const rows = trials.map((trial) => ({
    id: trial.id, sha256: hash(trial), ownerDecision: hash("owner"), haltDisposition: hash("disposition"),
    guardEvidence: hash("probe"), limits: { tokens: 2000, microUsd: 1, milliseconds: 5000 },
    broker: { route: trial.route, revision: "1", temperature: 0 },
  }))
  return { rows, tokens: 5000, microUsd: 2 }
}
