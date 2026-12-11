window.AllocConfig = {
    mode: new URLSearchParams(window.location.search)
    .get("modo") === "demo" ? "local" : "api",
    apiBaseUrl: "http://localhost:3000/api",
    requestTimeoutMs: 15000
};
