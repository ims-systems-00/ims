export function bandTone(
  band: string
): "success" | "info" | "warning" | "destructive" | "neutral" {
  if (band === "A" || band === "B") return "success";
  if (band === "C") return "info";
  if (band === "D") return "warning";
  if (band === "E") return "destructive";
  return "neutral";
}
