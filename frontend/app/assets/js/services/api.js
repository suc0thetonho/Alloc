/*
 * Alloc Link — adaptador Frontend para rotas v1 confirmadas em 04/12/2026.
 * Preserva o formato de dados usado por client.js e admin.js.
 * Atualização de empresa: contrato de PATCH /v1/company confirmado.
 * Edição de perfil segue indisponível: não há endpoint informado.
 */
(function () {
    "use strict";

    if (!window.AllocConfig?.apiBaseUrl) {
        throw new Error("Carregue config.js antes de api.js.");
    }

    const BASE_URL = String(window.AllocConfig.apiBaseUrl).replace(/\/+$/, "");
    const TIMEOUT = Number(window.AllocConfig.requestTimeoutMs) || 15000;
    const TOKEN_KEY = "alloc_api_token";
    const part = (value) => encodeURIComponent(String(value));
    const savedToken = () => sessionStorage.getItem(TOKEN_KEY);

    async function request(path, { method = "GET", body, auth = false } = {}) {
        const token = auth ? savedToken() : null;
        if (auth && !token) {
            const error = new Error("Faça login para acessar o painel administrativo.");
            error.status = 401;
            throw error;
        }

        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), TIMEOUT);
        let response;
        let payload = null;

        try {
            response = await fetch(`${BASE_URL}${path}`, {
                method,
                headers: {
                    ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
                    ...(token ? { Authorization: `Bearer ${token}` } : {})
                },
                ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
                signal: controller.signal
            });
            if (response.status !== 204) {
                const type = response.headers.get("content-type") || "";
                if (type.includes("application/json")) {
                    try {
                        payload = await response.json();
                    } catch {
                        throw new Error("O servidor retornou JSON inválido.");
                    }
                }
            }
        } catch (error) {
            if (error.name === "AbortError") {
                throw new Error("O servidor demorou para responder.");
            }
            if (error instanceof TypeError) {
                throw new Error("Não foi possível conectar ao servidor.");
            }
            throw error;
        } finally {
            clearTimeout(timer);
        }

        if (!response.ok || payload?.success === false) {
            const message = payload?.error?.message || payload?.message ||
                (response.status === 429
                    ? "Muitas solicitações. Aguarde um minuto e tente novamente."
                    : `Erro HTTP ${response.status}`);
            const error = new Error(message);
            error.status = response.status;
            error.code = payload?.error?.code;
            if (auth && response.status === 401) {
                sessionStorage.removeItem(TOKEN_KEY);
            }
            throw error;
        }
        if (response.status !== 204 && !payload) {
            throw new Error("O servidor não retornou uma resposta JSON.");
        }
        return payload;
    }

    function dataOf(response) {
        if (!response || response.success !== true || response.data === undefined) {
            throw new Error("A API retornou dados em formato inesperado.");
        }
        return response.data;
    }

    const imageKeys = new Set([
        "pc_case", "pc_cat", "pc_komatsu", "retro_case", "retro_cat",
        "trator_esteira", "caminhao", "caminhao-3-4", "caminhao-6x4",
        "caminhao_trucado", "retroescavadeira", "trator-esteira", "pa-carregadeira"
    ]);

    function imageKey(imageUrl) {
        if (typeof imageUrl !== "string" || !imageUrl.trim()) return "";
        const withoutQuery = imageUrl.trim().split(/[?#]/)[0].replace(/\\/g, "/");
        const key = withoutQuery.split("/").pop().replace(/\.(png|jpe?g|webp|svg)$/i, "");
        return imageKeys.has(key) ? key : "";
    }

    function machineFromApi(machine) {
        if (!machine || machine.id == null) {
            throw new Error("A API retornou uma máquina inválida.");
        }
        return {
            id: String(machine.id),
            name: machine.name || "",
            category: machine.type || "",
            type: machine.type || "",
            brand: machine.brand || "",
            model: machine.model || "",
            purpose: machine.purpose || "",
            description: machine.description || "",
            image: imageKey(machine.imageUrl),
            imageUrl: machine.imageUrl || "",
            origin: machine.origin || "propria",
            partner: machine.partnerName || "",
            partnerContact: machine.partnerContact || "",
            quantity: Number(machine.totalUnits ?? 0),
            maintenanceQty: Number(machine.maintenanceUnits ?? 0),
            active: machine.active !== false
            // availableUnits do Backend não desconta alocações: NÃO usar
            // como availableToday. O client.js consultará disponibilidade.
        };
    }

    function machineToApi(machine) {
        const own = machine.origin !== "terceiros";
        const partnerName = own ? null : String(machine.partner || "").trim();
        const partnerContact = own ? null : String(machine.partnerContact || "").trim();
        if (!own && (!partnerName || !partnerContact)) {
            throw new Error("Máquinas de terceiros exigem nome e contato do proprietário.");
        }
        return {
            name: String(machine.name || "").trim(),
            // O campo 'type' do Backend corresponde à categoria SQL.
            type: String(machine.category || machine.type || "").trim(),
            brand: String(machine.brand || "").trim(),
            model: String(machine.model || "").trim(),
            purpose: String(machine.purpose || "").trim(),
            description: String(machine.description || "").trim(),
            imageUrl: machine.imageUrl || machine.image || null,
            origin: own ? "propria" : "terceiros",
            partnerName,
            partnerContact,
            totalUnits: Number(machine.quantity),
            maintenanceUnits: Number(machine.maintenanceQty)
        };
    }

    async function pages(path, { auth = false } = {}) {
        const all = [];
        const limit = 100;
        for (let page = 1; page <= 100; page++) {
            const join = path.includes("?") ? "&" : "?";
            const response = await request(`${path}${join}page=${page}&limit=${limit}`, { auth });
            const rows = dataOf(response);
            if (!Array.isArray(rows)) throw new Error("A API não retornou uma lista.");
            all.push(...rows);
            const total = Number(response.meta?.total);
            if (rows.length < limit || (Number.isFinite(total) && all.length >= total)) {
                return all;
            }
        }
        throw new Error("Limite de paginação excedido.");
    }

    const statuses = { PENDING: "pendente", APPROVED: "aprovado", REJECTED: "recusado" };

    function orderFromApi(order) {
        return {
            id: String(order.id),
            protocol: order.protocol || "",
            machineId: String(order.machineId),
            name: order.customer?.name || "",
            phone: order.customer?.phone || "",
            email: order.customer?.email || "",
            location: order.location || "",
            start: order.period?.startDate || "",
            end: order.period?.endDate || "",
            quantity: Number(order.quantity || 1),
            status: statuses[order.status] || order.status,
            createdAt: order.createdAt || "",
            rejectionReason: order.rejectionReason || ""
        };
    }

    function bookingFromApi(booking) {
        return {
            id: String(booking.id),
            machineId: String(booking.machineId),
            customer: booking.customerName || "",
            location: booking.location || "",
            start: booking.startDate || "",
            end: booking.endDate || "",
            quantity: Number(booking.quantity || 1),
            status: booking.status || "ativa"
        };
    }

    function bookingToApi(booking) {
        return {
            machineId: String(booking.machineId),
            customerName: String(booking.customer || "").trim(),
            location: String(booking.location || "").trim(),
            startDate: booking.start,
            endDate: booking.end,
            quantity: Number(booking.quantity)
            // O Backend não possui campo 'contact' para alocações.
        };
    }

    async function login(credentials) {
        const result = dataOf(await request("/v1/auth/login", {
            method: "POST", body: credentials
        }));
        if (!result?.token) throw new Error("A API não retornou o token de autenticação.");
        sessionStorage.setItem(TOKEN_KEY, result.token);
        return result;
    }

    async function getSession() {
        if (!savedToken()) return { authenticated: false };
        const result = dataOf(await request("/v1/auth/me", { auth: true }));
        return { authenticated: true, ...result };
    }

    async function logout() {
        try {
            return await request("/v1/auth/logout", { method: "POST", auth: true });
        } finally {
            sessionStorage.removeItem(TOKEN_KEY);
        }
    }

    function companyFromApi(company) {
        if (!company || typeof company !== "object") return {};
        return {
            ...company,
            // O Backend ainda não fornece tagline, endereço e email.
            tagline: "",
            address: "",
            email: "",
            logo: company.logoUrl || "assets/logo-generica.svg",
            brand: company.primaryColor || "#278445"
        };
    }

    function companyToApi(company) {
        const rawLogo = company.logoUrl !== undefined ? company.logoUrl : company.logo;
        let logoUrl = null;
        if (typeof rawLogo === "string" && rawLogo.trim() &&
            rawLogo.trim() !== "assets/logo-generica.svg") {
            try {
                const url = new URL(rawLogo.trim());
                if (!["https:", "http:"].includes(url.protocol)) {
                    throw new Error("Protocolo inválido.");
                }
                if (rawLogo.trim().length > 2048) {
                    throw new Error("URL da logomarca muito longa.");
                }
                logoUrl = rawLogo.trim();
            } catch {
                throw new Error("A logo na API deve ser uma URL HTTP ou HTTPS pública. Upload local não é suportado.");
            }
        }
        return {
            name: String(company.name || "").trim(),
            description: String(company.description || "").trim() || null,
            phone: String(company.phone || "").trim() || null,
            whatsapp: String(company.whatsapp || "").trim() || null,
            city: String(company.city || "").trim() || null,
            state: String(company.state || "").trim().toUpperCase() || null,
            logoUrl,
            primaryColor: String(company.brand || company.primaryColor || "#278445").trim()
        };
    }

    async function getCompany() {
        return companyFromApi(dataOf(await request("/v1/company")));
    }

    async function updateCompany(company) {
        return companyFromApi(dataOf(await request("/v1/company", {
            method: "PATCH", auth: true, body: companyToApi(company)
        })));
    }

    async function getAvailability(id, start, end) {
        const params = new URLSearchParams({ startDate: start, endDate: end });
        const result = dataOf(await request(
            `/v1/machines/${part(id)}/availability?${params}`
        ));
        const available = Number(result.availableQuantity);
        if (result.availableQuantity == null || !Number.isInteger(available) || available < 0) {
            throw new Error("A API retornou disponibilidade inválida.");
        }
        return { ...result, available };
    }

    async function createRequest(form) {
        const body = {
            customerName: String(form.name || "").trim(),
            customerPhone: String(form.phone || "").trim(),
            machineId: String(form.machineId),
            quantity: Number(form.quantity),
            startDate: String(form.start || ""),
            endDate: String(form.end || ""),
            location: String(form.location || "").trim() || null
        };
        const result = dataOf(await request("/v1/orders", { method: "POST", body }));
        if (!result?.protocol || !result?.orderId) {
            throw new Error("A API não retornou o protocolo da solicitação.");
        }
        return {
            id: result.protocol,
            orderId: String(result.orderId),
            protocol: result.protocol,
            status: result.status,
            createdAt: result.createdAt,
            message: result.message
        };
    }

    async function getBookings() {
        const result = dataOf(await request("/v1/admin/allocations", { auth: true }));
        if (!Array.isArray(result)) throw new Error("A API não retornou a lista de alocações.");
        return result.map(bookingFromApi);
    }

    async function approveRequest(id, values = {}) {
        // O Backend aceita 'notes', mas NÃO aceita alterar 'location' na aprovação.
        const body = typeof values.notes === "string" ? { notes: values.notes } : {};
        return dataOf(await request(`/v1/admin/orders/${part(id)}/approve`, {
            method: "PATCH", auth: true, body
        }));
    }

    async function rejectRequest(id, reason) {
        if (!reason || !String(reason).trim()) {
            throw new Error("Informe um motivo para recusar a solicitação.");
        }
        return dataOf(await request(`/v1/admin/orders/${part(id)}/reject`, {
            method: "PATCH", auth: true, body: { reason: String(reason).trim() }
        }));
    }

    function unsupported(message) {
        throw new Error(message);
    }

    window.AllocApi = {
        login, getSession, logout,
        getPublicCompany: getCompany,
        getCompany,
        updateCompany,
        getProfile: () => getSession().then((session) => session.authenticated ? session : null),
        updateProfile: () => unsupported("O Backend não disponibilizou uma rota para editar o perfil."),
        getMachines: async () => (await pages("/v1/machines")).map(machineFromApi),
        getAdminMachines: async () => {
            const result = dataOf(await request("/v1/admin/machines", { auth: true }));
            if (!Array.isArray(result)) throw new Error("A API não retornou máquinas administrativas.");
            return result.map(machineFromApi);
        },
        getAvailability,
        createRequest,
        createMachine: (machine) => request("/v1/admin/machines", {
            method: "POST", auth: true, body: machineToApi(machine)
        }).then(dataOf),
        updateMachine: (id, machine) => request(`/v1/admin/machines/${part(id)}`, {
            method: "PUT", auth: true, body: machineToApi(machine)
        }).then(dataOf),
        getRequests: async () => (await pages("/v1/admin/orders", { auth: true })).map(orderFromApi),
        approveRequest,
        rejectRequest,
        getBookings,
        createBooking: (booking) => request("/v1/admin/allocations", {
            method: "POST", auth: true, body: bookingToApi(booking)
        }).then(dataOf),
        updateBooking: (id, booking) => request(`/v1/admin/allocations/${part(id)}`, {
            method: "PUT", auth: true, body: bookingToApi(booking)
        }).then(dataOf),
        endBooking: (id) => request(`/v1/admin/allocations/${part(id)}/return`, {
            method: "PATCH", auth: true
        }).then(dataOf)
    };
})();
