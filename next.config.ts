import type { NextConfig } from "next";

// QA-016: headers de seguridad en todas las respuestas — antes ausentes en el 100%
// (confirmado en producción). poweredByHeader además oculta "x-powered-by: Next.js".
const securityHeaders = [
  // HTTPS estricto: un año, incluye subdominios. Solo tiene efecto servido por HTTPS.
  { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
  // Anti-clickjacking.
  { key: "X-Frame-Options", value: "DENY" },
  // Anti-MIME sniffing.
  { key: "X-Content-Type-Options", value: "nosniff" },
  // No filtrar URLs internas en el Referer a terceros.
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  // Sin acceso a cámara/micrófono/geolocalización (no los usa la app).
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  // CSP restrictiva de base: la app es server-rendered; los estilos inline son del
  // diseño actual (style-src 'unsafe-inline' requerido por atributos style existentes)
  // y los scripts inline vienen del bootstrap de Next ('unsafe-inline' requerido en App
  // Router). Es una base razonable que bloquea framing externo, objetos y form-action
  // cruzado — endurecer script-src con nonces queda como mejora posterior.
  {
    key: "Content-Security-Policy",
    value: [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob:",
      "font-src 'self' data:",
      "connect-src 'self'",
      "frame-ancestors 'none'",
      "form-action 'self'",
      "base-uri 'self'",
      "object-src 'none'",
    ].join("; "),
  },
];

const nextConfig: NextConfig = {
  serverExternalPackages: ["pg", "@whiskeysockets/baileys", "pino"],
  poweredByHeader: false,
  async headers() {
    return [{ source: "/(.*)", headers: securityHeaders }];
  },
};

export default nextConfig;
