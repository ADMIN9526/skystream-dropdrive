
(function () {
    const BASE_URL = (manifest.baseUrl || "https://dropdrive.rip").replace(/\/+$/, "");

    const TURNSTILE_SITE_KEY = "0x4AAAAAAFWGUrSlc_hijW0Z";

    function getShortCode(value) {
        if (!value) return null;

        const input = String(value).trim();
        const match = input.match(/dropdrive\.rip\/d\/([A-Za-z0-9_-]+)/i);

        if (match) return match[1];

        const internal = input.match(/^dropdrive:\/\/([A-Za-z0-9_-]+)$/i);

        if (internal) return internal[1];

        if (/^[A-Za-z0-9_-]{6,30}$/.test(input)) {
            return input;
        }

        return null;
    }

    function getResponseBody(response) {
        if (!response) return "No response";

        const body = response.body;

        if (body === undefined || body === null) {
            return JSON.stringify(response);
        }

        if (typeof body === "string") {
            return body;
        }

        try {
            return JSON.stringify(body, null, 2);
        } catch (e) {
            return String(body);
        }
    }

    async function requestJson(method, url, body) {
        const headers = {
            "Accept": "application/json",
            "Referer": BASE_URL + "/"
        };

        let response;

        if (method === "POST") {
            headers["Content-Type"] = "application/json";

            response = await http_post(
                url,
                headers,
                JSON.stringify(body || {})
            );
        } else {
            response = await http_get(url, headers);
        }

        if (!response || response.statusCode < 200 || response.statusCode >= 300) {
            throw new Error(
                "DropDrive HTTP error: " +
                (response ? response.statusCode : "No response") +
                "\nResponse body:\n" +
                getResponseBody(response)
            );
        }

        const responseBody = getResponseBody(response);

        try {
            return JSON.parse(responseBody);
        } catch (e) {
            throw new Error(
                "Invalid JSON response from DropDrive:\n" +
                responseBody
            );
        }
    }

    async function getFile(shortCode) {
        const url = BASE_URL +
            "/api/files/" +
            encodeURIComponent(shortCode) +
            "?view=1";

        const file = await requestJson("GET", url);

        if (!file || !file.id || !file.name) {
            throw new Error("DropDrive file information is incomplete.");
        }

        return file;
    }

    function createItem(file) {
        function createItem(file) {
    const poster = file.thumbnailUrl ||
        "https://placehold.co/400x600.png?text=DropDrive";

    const episodeUrl = "dropdrive://" + file.shortCode;

    const episode = new Episode({
        name: file.name || "Video",
        season: 1,
        episode: 1,
        url: episodeUrl,
        posterUrl: poster
    });

    return new MultimediaItem({
        title: file.name,
        url: episodeUrl,
        posterUrl: poster,
        type: "movie",
        description:
            "DropDrive Video\n" +
            "Size: " + file.size + " bytes\n" +
            "Format: " + (file.mimeType || "Unknown") + "\n" +
            "Server: " + (file.serverName || "DropDrive"),
        episodes: [episode]
    });
}    }

    async function verifyDownload(shortCode) {
        const pageUrl = BASE_URL + "/d/" + shortCode;

        if (typeof solveCaptcha !== "function") {
            throw new Error(
                "SkyStream CAPTCHA solver is unavailable."
            );
        }

        const captchaToken = await solveCaptcha(
            TURNSTILE_SITE_KEY,
            pageUrl
        );

        if (!captchaToken || typeof captchaToken !== "string") {
            throw new Error(
                "Could not obtain a Turnstile verification token."
            );
        }

        const verification = await requestJson(
            "POST",
            BASE_URL + "/api/files/download-verification",
            {
                turnstile_token: captchaToken
            }
        );

        if (!verification.success || verification.verified !== true) {
            throw new Error(
                "DropDrive download verification failed:\n" +
                JSON.stringify(verification)
            );
        }

        return true;
    }

    async function getHome(cb) {
        cb({
            success: true,
            data: {
                "DropDrive": []
            }
        });
    }

    async function search(query, cb) {
        try {
            const shortCode = getShortCode(query);

            if (!shortCode) {
                return cb({
                    success: true,
                    data: []
                });
            }

            const file = await getFile(shortCode);

            cb({
                success: true,
                data: [createItem(file)]
            });
        } catch (e) {
            cb({
                success: false,
                errorCode: "SEARCH_ERROR",
                message: String(e)
            });
        }
    }

    async function load(url, cb) {
        try {
            const shortCode = getShortCode(url);

            if (!shortCode) {
                throw new Error("Invalid DropDrive link.");
            }

            const file = await getFile(shortCode);

            cb({
                success: true,
                data: createItem(file)
            });
        } catch (e) {
            cb({
                success: false,
                errorCode: "LOAD_ERROR",
                message: String(e)
            });
        }
    }

    async function loadStreams(url, cb) {
        try {
            const shortCode = getShortCode(url);

            if (!shortCode) {
                throw new Error("Invalid DropDrive link.");
            }

            // Step 1: Get file information.
            const file = await getFile(shortCode);

            if (file.previewable === false) {
                throw new Error("This file cannot be previewed.");
            }

            // Step 2: Complete Turnstile download verification.
            await verifyDownload(shortCode);

            // Step 3: Request the preview token.
            const tokenData = await requestJson(
                "POST",
                BASE_URL +
                    "/api/files/" +
                    encodeURIComponent(file.id) +
                    "/token",
                {
                    pwd: "",
                    storageServerId: null,
                    purpose: "preview"
                }
            );

            if (!tokenData.success || !tokenData.downloadUrl) {
                throw new Error(
                    "Could not generate DropDrive preview URL:\n" +
                    JSON.stringify(tokenData)
                );
            }

            // Step 4: Build the video content URL.
            let streamUrl = tokenData.downloadUrl;

            if (!/^https?:\/\//i.test(streamUrl)) {
                streamUrl = BASE_URL +
                    (streamUrl.charAt(0) === "/" ? "" : "/") +
                    streamUrl;
            }

            if (!/[?&]inline=1/.test(streamUrl)) {
                streamUrl += streamUrl.indexOf("?") >= 0
                    ? "&inline=1"
                    : "?inline=1";
            }

            // Step 5: Return the stream to SkyStream.
            cb({
                success: true,
                data: [
                    new StreamResult({
                        url: streamUrl,
                        source: "DropDrive",
                        quality: "Auto",
                        headers: {
                            "Referer": BASE_URL + "/d/" + shortCode
                        }
                    })
                ]
            });
        } catch (e) {
            cb({
                success: false,
                errorCode: "STREAM_ERROR",
                message: String(e)
            });
        }
    }

    globalThis.getHome = getHome;
    globalThis.search = search;
    globalThis.load = load;
    globalThis.loadStreams = loadStreams;
})();
