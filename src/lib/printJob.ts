/**
 * Sends a label PDF to the print queue, then watches it until the stores PC
 * has printed it (or gives up waiting and says so). Returns the final status
 * line to show; throws if the job couldn't be queued or the printer failed.
 */
export const printLabel = async (
  blob: Blob,
  fileName: string,
  onStatus: (status: string) => void
): Promise<string> => {
  onStatus("Sending to the printer…");

  const res = await fetch(`/api/print-jobs?name=${encodeURIComponent(fileName)}`, {
    method: "POST",
    headers: { "Content-Type": "application/pdf" },
    body: blob
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "Could not send the label to the printer");

  onStatus("Waiting for the stores PC to print it…");

  for (let attempt = 0; attempt < 20; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 2000));
    const check = await fetch(`/api/print-jobs?id=${data.id}`).then((r) => r.json());

    if (check.status === "printed") return "Printed ✓";
    if (check.status === "failed") {
      throw new Error(`The printer had a problem: ${check.error || "unknown error"}`);
    }
  }

  return "Sent, but not printed yet. Is the stores PC switched on? It will print as soon as it is.";
};

/** Saves a PDF to the device. */
export const downloadPdf = (blob: Blob, fileName: string) => {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");

  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
};
