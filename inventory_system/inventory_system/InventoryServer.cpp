#include "ApiApplication.h"
#include "vendor/httplib.h"
#include <atomic>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <iterator>
#ifdef _WIN32
#include <Windows.h>
#else
#include <csignal>
#endif

namespace fs = std::filesystem;
using json = nlohmann::json;
namespace {
httplib::Server* activeServer = nullptr;
#ifdef _WIN32
BOOL WINAPI stopServer(DWORD event) {
    if (event == CTRL_C_EVENT || event == CTRL_BREAK_EVENT || event == CTRL_CLOSE_EVENT) {
        if (activeServer) activeServer->stop();
        return TRUE;
    }
    return FALSE;
}
std::string utf8(const std::wstring& value) {
    const int length = WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, value.data(), static_cast<int>(value.size()), nullptr, 0, nullptr, nullptr);
    if (length <= 0 && !value.empty()) throw std::runtime_error("Invalid Unicode command argument.");
    std::string result(length, '\0');
    if (length) WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, value.data(), static_cast<int>(value.size()), result.data(), length, nullptr, nullptr);
    return result;
}
#else
void stopServer(int) { if (activeServer) activeServer->stop(); }
#endif
void respond(httplib::Response& response, const json& value, int status = 200) {
    response.status = status;
    response.set_header("Cache-Control", "no-store");
    response.set_content(value.dump(), "application/json; charset=utf-8");
}
void error(httplib::Response& response, int status, const std::string& message) { respond(response, {{"error", message}}, status); }
std::string mime(const fs::path& path) {
    const auto extension = path.extension().string();
    if (extension == ".html") return "text/html; charset=utf-8";
    if (extension == ".js" || extension == ".mjs") return "text/javascript; charset=utf-8";
    if (extension == ".css") return "text/css; charset=utf-8";
    if (extension == ".json" || extension == ".map") return "application/json; charset=utf-8";
    if (extension == ".svg") return "image/svg+xml";
    if (extension == ".png") return "image/png";
    if (extension == ".jpg" || extension == ".jpeg") return "image/jpeg";
    if (extension == ".webp") return "image/webp";
    if (extension == ".ico") return "image/x-icon";
    if (extension == ".woff2") return "font/woff2";
    if (extension == ".woff") return "font/woff";
    if (extension == ".wasm") return "application/wasm";
    if (extension == ".bcmap" || extension == ".traineddata") return "application/octet-stream";
    return "application/octet-stream";
}
fs::path defaultRoot(const std::string& executable) {
    if (fs::exists(fs::current_path() / "inventory-front-end")) return fs::current_path();
    auto folder = fs::absolute(fs::u8path(executable)).parent_path();
    for (auto candidate = folder; !candidate.empty(); candidate = candidate.parent_path()) {
        if (fs::exists(candidate / "inventory-front-end")) return candidate;
        if (candidate == candidate.parent_path()) break;
    }
    return folder;
}
int run(const std::vector<std::string>& args) {
    try {
        const auto root = defaultRoot(args.front());
        auto database = root / "data" / "inventory.sqlite";
        auto staticDir = root / "inventory-front-end" / "dist";
        std::string devOrigin;
        std::string bindAddress = "127.0.0.1";
        std::vector<std::string> allowedHosts;
        int port = 8080;
        for (std::size_t i = 1; i < args.size(); ++i) {
            if (args[i] == "--help") {
                std::cout << "inventory-api [--bind 127.0.0.1] [--allowed-host HOST:PORT] [--port 8080] [--database PATH] [--static-dir PATH] [--dev-origin http://127.0.0.1:5173]\n";
                return 0;
            }
            if (i + 1 >= args.size()) throw std::runtime_error("A command option requires a value.");
            const auto option = args[i], value = args[++i];
            if (option == "--port") {
                if (value.empty() || value.find_first_not_of("0123456789") != std::string::npos) throw std::runtime_error("Port must be an integer.");
                port = std::stoi(value); if (port < 1 || port > 65535) throw std::runtime_error("Port must be between 1 and 65535.");
            } else if (option == "--bind") {
                if (value != "127.0.0.1" && value != "0.0.0.0") throw std::runtime_error("Bind address must be 127.0.0.1 or 0.0.0.0.");
                bindAddress = value;
            } else if (option == "--allowed-host") {
                if (!std::regex_match(value, std::regex(R"(^[A-Za-z0-9][A-Za-z0-9.-]*(?::[0-9]{1,5})?$)"))) throw std::runtime_error("Allowed host must be a hostname with an optional port.");
                allowedHosts.push_back(value);
            } else if (option == "--database") database = fs::u8path(value);
            else if (option == "--static-dir") staticDir = fs::u8path(value);
            else if (option == "--dev-origin") {
                if (!std::regex_match(value, std::regex(R"(^http://(127\.0\.0\.1|localhost):[0-9]{1,5}$)"))) throw std::runtime_error("Development Origin must be a loopback HTTP origin.");
                devOrigin = value;
            } else throw std::runtime_error("Unknown option: " + option);
        }
        database = fs::absolute(database);
        staticDir = fs::weakly_canonical(fs::absolute(staticDir));
        ApiApplication app(database);
        httplib::Server server;
        server.set_payload_max_length(2 * 1024 * 1024);
        server.set_read_timeout(15, 0); server.set_write_timeout(15, 0);
        const auto loopbackHost = "127.0.0.1:" + std::to_string(port), localhostHost = "localhost:" + std::to_string(port);
        server.set_pre_routing_handler([&](const httplib::Request& request, httplib::Response& response) {
            response.set_header("X-Content-Type-Options", "nosniff");
            response.set_header("Referrer-Policy", "no-referrer");
            response.set_header("Content-Security-Policy", "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'");
            const auto host = request.get_header_value("Host");
            bool allowed = host == loopbackHost || host == localhostHost;
            for (const auto& configuredHost : allowedHosts) if (host == configuredHost) allowed = true;
            if (!allowed) { error(response, 403, "Недопустим адрес на сървъра."); return httplib::Server::HandlerResponse::Handled; }
            return httplib::Server::HandlerResponse::Unhandled;
        });
        server.Get("/api/health", [&](const httplib::Request&, httplib::Response& response) {
            respond(response, {{"status", "ok"}, {"application", "invenstory"}, {"storage", "sqlite"}});
        });
        server.Get("/api/state", [&](const httplib::Request&, httplib::Response& response) { respond(response, app.state()); });
        server.Post("/api/commands", [&](const httplib::Request& request, httplib::Response& response) {
            const auto origin = request.get_header_value("Origin");
            if (!origin.empty() && origin != "http://" + request.get_header_value("Host") && origin != devOrigin) {
                error(response, 403, "Заявката трябва да идва от същото приложение."); return;
            }
            const auto contentType = request.get_header_value("Content-Type");
            if (!std::regex_match(contentType, std::regex(R"(^application/json(?:\s*;\s*charset=utf-8)?\s*$)", std::regex::icase))) {
                error(response, 415, "Изпратете заявката като application/json."); return;
            }
            try { respond(response, app.command(json::parse(request.body))); }
            catch (const ApiError& e) { error(response, e.status, e.what()); }
            catch (const json::exception&) { error(response, 400, "Невалиден JSON в заявката."); }
            catch (const std::exception& e) { std::cerr << "API failure: " << e.what() << '\n'; error(response, 500, "Възникна грешка при обработка на заявката."); }
        });
        server.Get(R"(/.*)", [&](const httplib::Request& request, httplib::Response& response) {
            if (request.path == "/api" || request.path.compare(0, 5, "/api/") == 0) { error(response, 404, "Неизвестен API адрес."); return; }
            if (request.path.find_first_of("\\:\0", 0, 3) != std::string::npos) { error(response, 400, "Невалиден файлов адрес."); return; }
            const auto relative = fs::u8path(request.path.substr(1));
            for (const auto& part : relative) if (part == "..") { error(response, 403, "Недопустим файлов адрес."); return; }
            auto file = fs::weakly_canonical(staticDir / relative);
            const auto resolvedRelative = file.lexically_relative(staticDir);
            if (resolvedRelative.empty() || *resolvedRelative.begin() == "..") { error(response, 403, "Недопустим файлов адрес."); return; }
            if (!fs::is_regular_file(file) && (request.path == "/" || !relative.has_extension())) file = staticDir / "index.html";
            if (!fs::is_regular_file(file)) { error(response, 404, "Файлът не е намерен. Изградете фронтенда преди стартиране."); return; }
            std::ifstream stream(file, std::ios::binary);
            if (!stream) { error(response, 500, "Файлът не може да се прочете."); return; }
            std::string body((std::istreambuf_iterator<char>(stream)), std::istreambuf_iterator<char>());
            response.set_header("Cache-Control", "no-cache"); response.set_content(body, mime(file));
        });
        server.set_exception_handler([](const httplib::Request&, httplib::Response& response, std::exception_ptr exception) {
            try { if (exception) std::rethrow_exception(exception); }
            catch (const std::exception& e) { std::cerr << "Server failure: " << e.what() << '\n'; }
            error(response, 500, "Възникна грешка в сървъра.");
        });
        server.set_error_handler([](const httplib::Request&, httplib::Response& response) {
            if (response.body.empty()) error(response, response.status, "Невалидна HTTP заявка.");
        });
        activeServer = &server;
#ifdef _WIN32
        SetConsoleCtrlHandler(stopServer, TRUE);
#else
        std::signal(SIGINT, stopServer); std::signal(SIGTERM, stopServer);
#endif
        std::cout << "Invenstory: http://" << bindAddress << ':' << port << "\nDatabase: " << database.u8string() << "\nFrontend: " << staticDir.u8string() << '\n' << std::flush;
        const bool success = server.listen(bindAddress, port);
        activeServer = nullptr;
        if (!success) { std::cerr << "Cannot bind " << bindAddress << ':' << port << ". Another application may use it.\n"; return 1; }
        return 0;
    } catch (const std::exception& e) { std::cerr << "Startup failed: " << e.what() << '\n'; return 1; }
}
}
#ifdef _WIN32
int wmain(int argc, wchar_t* argv[]) {
    std::vector<std::string> args;
    try { for (int i = 0; i < argc; ++i) args.push_back(utf8(argv[i])); }
    catch (const std::exception& e) { std::cerr << e.what() << '\n'; return 1; }
    return run(args);
}
#else
int main(int argc, char* argv[]) { return run(std::vector<std::string>(argv, argv + argc)); }
#endif
