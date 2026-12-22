#pragma once
#include "InventoryCheckService.h"
#include "OrderService.h"
#include "vendor/json.hpp"
#include "sqlite/sqlite3.h"
#include <filesystem>
#include <mutex>

class ApiError : public std::runtime_error {
public:
    int status;
    ApiError(int status, const std::string& message) : std::runtime_error(message), status(status) {}
};

// The application's mutex serializes API reads, domain commands and durable commits.
// Domain services remain the authority for stock, reservation and order rules.
class ApiApplication {
public:
    explicit ApiApplication(const std::filesystem::path& databasePath);
    ~ApiApplication();
    ApiApplication(const ApiApplication&) = delete;
    ApiApplication& operator=(const ApiApplication&) = delete;
    nlohmann::json state();
    nlohmann::json command(const nlohmann::json& request);
private:
    std::mutex mutex;
    sqlite3* database = nullptr;
#ifdef _WIN32
    void* databaseLock = nullptr;
#else
    int databaseLock = -1;
#endif
    std::int64_t revision = 0;
    int nextMaterialId = 1;
    int nextTypeId = 1;
    std::map<int, std::string> types;
    std::string warehouse;
    nlohmann::json invoices = nlohmann::json::array();
    MaterialService materials;
    InventoryStore store;
    StockService stock;
    OrderService orders;
    InventoryCheckService checks;
    nlohmann::json frontendDatabase() const;
    nlohmann::json snapshot() const;
    void restore(const nlohmann::json& saved);
    void persist();
    void execute(const std::string& command, const nlohmann::json& payload);
    void setMaterialActive(int id, bool active);
};
