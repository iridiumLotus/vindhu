import { readFileSync } from "node:fs";
/** The IPv4 default gateway from /proc/net/route (Linux), or null. */
export function readDefaultGateway(routes = readFileOrNull("/proc/net/route")) {
    for (const line of (routes ?? "").split("\n").slice(1)) {
        const [, destination, gateway] = line.trim().split(/\s+/);
        if (destination !== "00000000" || !gateway || !/^[0-9A-Fa-f]{8}$/.test(gateway))
            continue;
        // Little-endian hex: 0100A8C0 is 192.168.0.1.
        const n = parseInt(gateway, 16);
        if (n === 0)
            continue;
        return [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, n >>> 24].join(".");
    }
    return null;
}
function readFileOrNull(path) {
    try {
        return readFileSync(path, "utf8");
    }
    catch {
        return null;
    }
}
function required(name, fallback) {
    const v = process.env[name] ?? fallback;
    if (!v)
        throw new Error(`Missing required environment variable ${name}`);
    return v;
}
export function loadConfig() {
    const devOtp = process.env.DEV_OTP === "true";
    // Dev defaults only apply when DEV_OTP is on, so a production deploy fails fast on missing secrets.
    const dev = (v) => (devOtp ? v : undefined);
    return {
        port: Number(process.env.PORT ?? 8080),
        databaseUrl: required("DATABASE_URL", dev("postgres://vindhu:vindhu@localhost:5432/vindhu")),
        jwtSecret: required("JWT_SECRET", dev("dev-jwt-secret-change-me")),
        devOtp,
        otpPepper: required("OTP_PEPPER", dev("dev-otp-pepper")),
        matrix: {
            internalUrl: required("MATRIX_INTERNAL_URL", dev("http://localhost:8008")),
            publicUrl: required("MATRIX_PUBLIC_URL", dev("http://localhost:8008")),
            serverName: required("MATRIX_SERVER_NAME", dev("vindhu.local")),
            registrationSharedSecret: required("MATRIX_REGISTRATION_SHARED_SECRET", dev("dev-registration-secret")),
            passwordPepper: required("MATRIX_PASSWORD_PEPPER", dev("dev-matrix-password-pepper")),
        },
        internalToken: required("INTERNAL_TOKEN", dev("dev-internal-token")),
        contactEmail: process.env.CONTACT_EMAIL ?? "privacy@example.com",
        siteUrl: (process.env.SITE_URL ?? "https://vindhu.date").replace(/\/+$/, ""),
        smtpUrl: process.env.SMTP_URL || null,
        mailFrom: process.env.MAIL_FROM ?? `Vindhu <${process.env.CONTACT_EMAIL ?? "noreply@example.com"}>`,
        reviewEmail: process.env.REVIEW_EMAIL?.trim().toLowerCase() || null,
        reviewCode: /^\d{6}$/.test(process.env.REVIEW_CODE ?? "") ? process.env.REVIEW_CODE : null,
        reviewContacts: (process.env.REVIEW_CONTACTS ?? "").split(",").map((e) => e.trim().toLowerCase()).filter(Boolean),
        turnstileSecret: process.env.TURNSTILE_SECRET?.trim() || null,
        testEmails: (process.env.TEST_EMAILS ?? "").split(",").map((e) => e.trim().toLowerCase()).filter(Boolean),
        adminEmails: (process.env.ADMIN_EMAILS ?? "").split(",").map((e) => e.trim().toLowerCase()).filter(Boolean),
        blockedWords: (process.env.BLOCKED_WORDS ?? "").split(",").map((w) => w.trim()).filter(Boolean),
        adminPublic: process.env.ADMIN_PUBLIC === "true",
        adminUrl: process.env.ADMIN_URL || null,
        dockerGateway: readDefaultGateway(),
    };
}
//# sourceMappingURL=config.js.map