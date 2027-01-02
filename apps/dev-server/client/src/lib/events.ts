// The two records the preview's inspector shows: one line of the event log and one card variable
// as the variables panel lists it. They live here so neither the log, the inspector nor the
// workspace canvas has to reach into a renderer for a type.
export interface PreviewEvent {
  t: number
  kind: 'stat' | 'action' | 'error'
  text: string
}

export interface VarSnapshot {
  name: string
  type: string
  value: unknown
}
