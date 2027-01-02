"use client";

// Last-resort boundary (errors in the root layout). Must render its own <html>.
export default function GlobalError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="en">
      <body style={{ fontFamily: "system-ui, sans-serif", display: "flex", minHeight: "100vh", alignItems: "center", justifyContent: "center", margin: 0 }}>
        <div style={{ textAlign: "center", padding: 24 }}>
          <h1 style={{ fontSize: 20 }}>PingLoop hit an error</h1>
          <p style={{ color: "#5b6b66" }}>Your follow-ups keep running. Reload to continue.</p>
          <button onClick={reset} style={{ marginTop: 12, height: 44, padding: "0 20px", border: 0, borderRadius: 12, background: "#1a9d72", color: "#fff", fontWeight: 600 }}>
            Reload
          </button>
        </div>
      </body>
    </html>
  );
}
