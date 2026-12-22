#include "ApiApplication.h"
#include <algorithm>
#include <cmath>
#include <iomanip>
#include <limits>
#include <regex>
#include <sstream>
#ifdef _WIN32
#include <Windows.h>
#else
#include <fcntl.h>
#include <sys/file.h>
#include <unistd.h>
#endif

using json = nlohmann::json;
namespace {
void require(bool condition, const std::string& message) {
    if (!condition) throw ApiError(400, message);
}
std::string trim(std::string text) {
    const auto first = text.find_first_not_of(" \t\r\n\f\v");
    if (first == std::string::npos) return "";
    return text.substr(first, text.find_last_not_of(" \t\r\n\f\v") - first + 1);
}
const json& field(const json& value, const char* key) {
    require(value.is_object() && value.contains(key), std::string("Липсва поле: ") + key);
    return value.at(key);
}
std::string text(const json& value, const char* key, bool required = false, std::size_t max = 10000) {
    const auto& result = field(value, key);
    require(result.is_string(), std::string("Невалиден текст: ") + key);
    auto s = result.get<std::string>();
    require(s.size() <= max && s.find('\0') == std::string::npos, "Текстът е твърде дълъг или съдържа невалиден знак.");
    if (required) { s = trim(s); require(!s.empty(), std::string("Попълнете поле: ") + key); }
    return s;
}
int integer(const json& value, bool positive = false) {
    require(value.is_number_integer(), "Количеството трябва да е цяло число.");
    require(!value.is_number_unsigned() || value.get<std::uint64_t>() <= 2147483647, "Количеството е твърде голямо.");
    const auto n = value.get<std::int64_t>();
    require(n >= (positive ? 1 : 0) && n <= 2147483647, "Количеството трябва да е между 0 и 2 147 483 647.");
    return static_cast<int>(n);
}
double dimension(const json& value) {
    require(value.is_number(), "Размерът трябва да е число.");
    const auto n = value.get<double>();
    require(std::isfinite(n) && n > 0 && n <= 1000000, "Размерът трябва да е положителен и до 1 000 000 mm.");
    return n;
}
int identifier(const std::string& value, const std::string& prefix) {
    require(value.size() >= prefix.size() + 5 && value.size() <= prefix.size() + 11 &&
        value.compare(0, prefix.size() + 1, prefix + "-") == 0, "Невалиден идентификатор.");
    const auto digits = value.substr(prefix.size() + 1);
    require(digits.find_first_not_of("0123456789") == std::string::npos, "Невалиден идентификатор.");
    try { const auto n = std::stoll(digits); require(n > 0 && n <= 2147483647, "Невалиден идентификатор."); return static_cast<int>(n); }
    catch (const std::exception&) { throw ApiError(400, "Невалиден идентификатор."); }
}
int idField(const json& value, const char* key, const std::string& prefix) { return identifier(text(value, key, true, 30), prefix); }
std::string id(const char* prefix, int n) { std::ostringstream out; out << prefix << '-' << std::setfill('0') << std::setw(4) << n; return out.str(); }
bool sameName(const std::string& a, const std::string& b) {
#ifdef _WIN32
    const auto wide = [](const std::string& s) {
        int length = MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, s.data(), static_cast<int>(s.size()), nullptr, 0);
        require(length > 0, "Невалиден UTF-8 текст.");
        std::wstring result(length, L'\0');
        MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, s.data(), static_cast<int>(s.size()), result.data(), length);
        return result;
    };
    const auto wa = wide(a), wb = wide(b);
    return CompareStringOrdinal(wa.data(), static_cast<int>(wa.size()), wb.data(), static_cast<int>(wb.size()), TRUE) == CSTR_EQUAL;
#else
    auto lower = [](std::string s) { for (auto& c : s) if (c >= 'A' && c <= 'Z') c += 'a' - 'A'; return s; };
    return lower(a) == lower(b);
#endif
}
std::string iso(std::time_t value) {
    std::tm t{};
#ifdef _WIN32
    gmtime_s(&t, &value);
#else
    gmtime_r(&value, &t);
#endif
    std::ostringstream out; out << std::put_time(&t, "%Y-%m-%dT%H:%M:%S.000Z"); return out.str();
}
std::time_t parseDate(const std::string& value) {
    static const std::regex pattern(R"(^([0-9]{4})-([0-9]{2})-([0-9]{2})T([0-9]{2}):([0-9]{2}):([0-9]{2})(?:\.[0-9]{1,9})?(Z|[+-][0-9]{2}:[0-9]{2})$)");
    std::smatch m; require(std::regex_match(value, m, pattern), "Изберете валидна ISO дата с часова зона.");
    std::tm t{}; t.tm_year = std::stoi(m[1]) - 1900; t.tm_mon = std::stoi(m[2]) - 1; t.tm_mday = std::stoi(m[3]);
    t.tm_hour = std::stoi(m[4]); t.tm_min = std::stoi(m[5]); t.tm_sec = std::stoi(m[6]);
    require(t.tm_year >= 70 && t.tm_year <= 8099 && t.tm_mon >= 0 && t.tm_mon <= 11 && t.tm_mday >= 1 && t.tm_mday <= 31 && t.tm_hour <= 23 && t.tm_min <= 59 && t.tm_sec <= 59, "Невалидна дата.");
    const auto original = t;
#ifdef _WIN32
    auto result = _mkgmtime(&t);
#else
    auto result = timegm(&t);
#endif
    require(result >= 0 && original.tm_year == t.tm_year && original.tm_mon == t.tm_mon && original.tm_mday == t.tm_mday, "Невалидна календарна дата.");
    const auto zone = m[7].str();
    if (zone != "Z") {
        int h = std::stoi(zone.substr(1, 2)), min = std::stoi(zone.substr(4, 2));
        require(h <= 23 && min <= 59, "Невалидна часова зона.");
        result -= (zone[0] == '+' ? 1 : -1) * (h * 3600 + min * 60);
    }
    require(result >= 0 && result <= std::time(nullptr), "Датата не може да бъде в бъдещето.");
    return result;
}
std::string orderStatus(OrderStatus status) {
    switch (status) { case OrderStatus::New: return "new"; case OrderStatus::Confirmed: return "confirmed";
    case OrderStatus::InProduction: return "production"; case OrderStatus::Completed: return "completed"; case OrderStatus::Cancelled: return "cancelled"; }
    throw std::runtime_error("Invalid stored order status.");
}
std::string movementType(StockMovementType type) {
    switch (type) { case StockMovementType::Delivery: return "delivery"; case StockMovementType::Correction: return "correction";
    case StockMovementType::OrderUsage: return "usage"; case StockMovementType::Inventory: return "inventory"; }
    throw std::runtime_error("Invalid stored movement type.");
}
class Statement {
public:
    sqlite3_stmt* handle = nullptr;
    Statement(sqlite3* db, const char* sql) { if (sqlite3_prepare_v2(db, sql, -1, &handle, nullptr) != SQLITE_OK) throw std::runtime_error(sqlite3_errmsg(db)); }
    ~Statement() { sqlite3_finalize(handle); }
};
void sql(sqlite3* db, const char* command) {
    if (sqlite3_exec(db, command, nullptr, nullptr, nullptr) != SQLITE_OK) throw std::runtime_error(sqlite3_errmsg(db));
}
}

ApiApplication::ApiApplication(const std::filesystem::path& path)
    : warehouse("Основен склад"), stock(store, materials), orders(store, materials), checks(store, materials) {
    if (!path.parent_path().empty()) std::filesystem::create_directories(path.parent_path());
    const auto canonicalPath = std::filesystem::weakly_canonical(std::filesystem::absolute(path));
    auto lockPath = canonicalPath; lockPath += ".lock";
#ifdef _WIN32
    databaseLock = CreateFileW(lockPath.c_str(), GENERIC_READ | GENERIC_WRITE, 0, nullptr, OPEN_ALWAYS, FILE_ATTRIBUTE_NORMAL, nullptr);
    if (databaseLock == INVALID_HANDLE_VALUE) { databaseLock = nullptr; throw std::runtime_error("This database is already opened by another application, or the data folder is not writable."); }
#else
    databaseLock = open(lockPath.c_str(), O_CREAT | O_RDWR, 0600);
    if (databaseLock < 0 || flock(databaseLock, LOCK_EX | LOCK_NB) != 0) {
        if (databaseLock >= 0) close(databaseLock); databaseLock = -1;
        throw std::runtime_error("This database is already opened by another application, or the data folder is not writable.");
    }
#endif
    const auto closeLock = [&] {
#ifdef _WIN32
        if (databaseLock) CloseHandle(databaseLock); databaseLock = nullptr;
#else
        if (databaseLock >= 0) close(databaseLock); databaseLock = -1;
#endif
    };
    const auto utf8 = canonicalPath.u8string();
    if (sqlite3_open_v2(utf8.c_str(), &database, SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE | SQLITE_OPEN_FULLMUTEX, nullptr) != SQLITE_OK) {
        std::string error = database ? sqlite3_errmsg(database) : "Cannot open database.";
        sqlite3_close(database); database = nullptr; closeLock(); throw std::runtime_error(error);
    }
    try {
        sqlite3_busy_timeout(database, 5000);
        sql(database, "PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS application_state (id INTEGER PRIMARY KEY CHECK(id=1), snapshot TEXT NOT NULL);");
        Statement statement(database, "SELECT snapshot FROM application_state WHERE id=1");
        const auto result = sqlite3_step(statement.handle);
        if (result == SQLITE_ROW) {
            const auto content = reinterpret_cast<const char*>(sqlite3_column_text(statement.handle, 0));
            restore(json::parse(content));
        } else if (result == SQLITE_DONE) persist();
        else throw std::runtime_error(sqlite3_errmsg(database));
    } catch (...) { sqlite3_close(database); database = nullptr; closeLock(); throw; }
}
ApiApplication::~ApiApplication() {
    sqlite3_close(database);
#ifdef _WIN32
    if (databaseLock) CloseHandle(databaseLock);
#else
    if (databaseLock >= 0) close(databaseLock);
#endif
}

json ApiApplication::frontendDatabase() const {
    json db{{"version", 1}, {"materials", json::array()}, {"orders", json::array()}, {"movements", json::array()}, {"checks", json::array()}, {"types", json::array()}, {"warehouse", warehouse}, {"balances", json::object()}};
    db["invoices"] = invoices;
    for (const auto& type : types) db["types"].push_back(type.second);
    for (const auto& material : materials.materials) {
        const auto size = material.getMeasurements();
        const auto balance = stock.getBalance(material.getId());
        db["balances"][id("MAT", material.getId())] = {{"stock", balance.physicalQuantity}, {"reserved", balance.reservedQuantity}, {"available", balance.getAvailableQuantity()}};
        db["materials"].push_back({{"id", id("MAT", material.getId())}, {"name", material.getName()}, {"type", types.at(material.getMaterialTypeId())},
            {"description", material.getDescription()}, {"width", size.widthMm}, {"height", size.heightMm}, {"thickness", size.thicknessMm}, {"minimum", material.getMinStock()}, {"active", material.getActive()}});
    }
    for (const auto& entry : store.orders) {
        const auto& order = entry.second;
        json result{{"id", id("ORD", order.id)}, {"customer", order.customerName}, {"notes", order.notes}, {"items", json::array()}, {"status", orderStatus(order.status)}, {"created", iso(order.createdAt)}, {"required", json::object()}};
        for (const auto& usage : order.materials) result["required"][id("MAT", usage.materialId)] = usage.requiredQuantity;
        for (const auto& item : order.items) result["items"].push_back({{"materialId", id("MAT", item.materialId)}, {"width", item.widthMm}, {"height", item.heightMm}, {"quantity", item.quantity}});
        if (order.status == OrderStatus::Completed) {
            result["used"] = json::object();
            for (const auto& usage : order.materials) result["used"][id("MAT", usage.materialId)] = usage.usedQuantity;
        }
        db["orders"].push_back(result);
    }
    for (const auto& movement : store.movements) {
        json result{{"id", id("MOV", movement.id)}, {"materialId", id("MAT", movement.materialId)}, {"type", movementType(movement.type)}, {"delta", movement.quantityDelta},
            {"before", movement.previousQuantity}, {"after", movement.newQuantity}, {"reason", movement.reason}, {"date", iso(movement.occurredAt)}};
        if (movement.orderId) result["orderId"] = id("ORD", movement.orderId);
        db["movements"].push_back(result);
    }
    for (const auto& entry : store.checks) {
        const auto& check = entry.second;
        json result{{"id", id("INV", check.id)}, {"notes", check.notes}, {"date", iso(check.createdAt)}, {"status", check.status == InventoryCheckStatus::Draft ? "draft" : "confirmed"}, {"counts", json::array()}};
        for (const auto& item : check.items) result["counts"].push_back({{"materialId", id("MAT", item.materialId)}, {"system", item.systemQuantity}, {"counted", item.countedQuantity}, {"lastMovement", item.lastMovementIdAtCount ? id("MOV", item.lastMovementIdAtCount) : ""}});
        db["checks"].push_back(result);
    }
    return db;
}

json ApiApplication::snapshot() const {
    json saved{{"schema", 1}, {"revision", revision}, {"nextMaterialId", nextMaterialId}, {"nextTypeId", nextTypeId}, {"nextOrderId", store.nextOrderId}, {"nextCheckId", store.nextCheckId},
        {"warehouse", warehouse}, {"types", json::array()}, {"materials", json::array()}, {"orders", json::array()}, {"movements", json::array()}, {"checks", json::array()}};
    saved["invoices"] = invoices;
    for (const auto& type : types) saved["types"].push_back({{"id", type.first}, {"name", type.second}});
    for (const auto& material : materials.materials) {
        const auto size = material.getMeasurements();
        saved["materials"].push_back({{"id", material.getId()}, {"name", material.getName()}, {"description", material.getDescription()}, {"width", size.widthMm}, {"height", size.heightMm},
            {"thickness", size.thicknessMm}, {"type", material.getMaterialTypeId()}, {"minimum", material.getMinStock()}, {"active", material.getActive()}});
    }
    for (const auto& entry : store.orders) {
        const auto& order = entry.second;
        json value{{"id", order.id}, {"number", order.orderNumber}, {"customer", order.customerName}, {"status", static_cast<int>(order.status)}, {"created", order.createdAt}, {"completed", order.completedAt}, {"notes", order.notes}, {"items", json::array()}, {"materials", json::array()}};
        for (const auto& item : order.items) value["items"].push_back({{"material", item.materialId}, {"width", item.widthMm}, {"height", item.heightMm}, {"quantity", item.quantity}, {"notes", item.notes}});
        for (const auto& usage : order.materials) value["materials"].push_back({{"material", usage.materialId}, {"required", usage.requiredQuantity}, {"reserved", usage.reservedQuantity}, {"used", usage.usedQuantity}});
        saved["orders"].push_back(value);
    }
    for (const auto& movement : store.movements) saved["movements"].push_back({{"id", movement.id}, {"material", movement.materialId}, {"order", movement.orderId}, {"type", static_cast<int>(movement.type)},
        {"delta", movement.quantityDelta}, {"before", movement.previousQuantity}, {"after", movement.newQuantity}, {"occurred", movement.occurredAt}, {"created", movement.createdAt}, {"reason", movement.reason}});
    for (const auto& entry : store.checks) {
        const auto& check = entry.second;
        json value{{"id", check.id}, {"status", static_cast<int>(check.status)}, {"created", check.createdAt}, {"confirmed", check.confirmedAt}, {"notes", check.notes}, {"items", json::array()}};
        for (const auto& item : check.items) value["items"].push_back({{"material", item.materialId}, {"system", item.systemQuantity}, {"counted", item.countedQuantity}, {"movement", item.stockMovementId}, {"lastMovement", item.lastMovementIdAtCount}});
        saved["checks"].push_back(value);
    }
    return saved;
}

void ApiApplication::restore(const json& saved) {
    if (saved.at("schema") != 1) throw std::runtime_error("Unsupported database schema.");
    std::vector<Material> newMaterials;
    std::map<int, std::string> newTypes;
    std::map<int, Order> newOrders;
    std::map<int, InventoryCheck> newChecks;
    std::vector<StockMovement> newMovements;
    for (const auto& type : saved.at("types")) newTypes.emplace(type.at("id").get<int>(), type.at("name").get<std::string>());
    for (const auto& m : saved.at("materials")) {
        if (!newTypes.count(m.at("type").get<int>())) throw std::runtime_error("Invalid stored material type.");
        newMaterials.emplace_back(m.at("id"), m.at("name"), m.at("description"), Measurements{m.at("width"), m.at("height"), m.at("thickness")}, m.at("type"), m.at("active"), m.at("minimum"));
    }
    for (const auto& o : saved.at("orders")) {
        Order order; order.id = o.at("id"); order.orderNumber = o.at("number"); order.customerName = o.at("customer"); order.status = static_cast<OrderStatus>(o.at("status").get<int>());
        order.createdAt = o.at("created"); order.completedAt = o.at("completed"); order.notes = o.at("notes");
        orderStatus(order.status);
        for (const auto& i : o.at("items")) order.items.push_back({i.at("material"), i.at("width"), i.at("height"), i.at("quantity"), i.at("notes")});
        for (const auto& u : o.at("materials")) order.materials.push_back({u.at("material"), u.at("required"), u.at("reserved"), u.at("used")});
        if (!newOrders.emplace(order.id, order).second) throw std::runtime_error("Duplicate stored order.");
    }
    for (const auto& m : saved.at("movements")) {
        auto type = static_cast<StockMovementType>(m.at("type").get<int>()); movementType(type);
        newMovements.push_back({m.at("id"), m.at("material"), m.at("order"), type, m.at("delta"), m.at("before"), m.at("after"), m.at("occurred"), m.at("created"), m.at("reason")});
    }
    for (const auto& c : saved.at("checks")) {
        InventoryCheck check; check.id = c.at("id"); check.status = static_cast<InventoryCheckStatus>(c.at("status").get<int>());
        if (check.status != InventoryCheckStatus::Draft && check.status != InventoryCheckStatus::Confirmed) throw std::runtime_error("Invalid stored inventory check status.");
        check.createdAt = c.at("created"); check.confirmedAt = c.at("confirmed"); check.notes = c.at("notes");
        for (const auto& i : c.at("items")) check.items.push_back({i.at("material"), i.at("system"), i.at("counted"), i.at("movement"), i.at("lastMovement")});
        if (!newChecks.emplace(check.id, check).second) throw std::runtime_error("Duplicate stored inventory check.");
    }
    // Read scalar values before swapping to preserve the old state if parsing fails.
    auto newInvoices = saved.value("invoices", json::array());
    if (!newInvoices.is_array()) throw std::runtime_error("Invalid stored invoices.");
    auto newWarehouse = saved.at("warehouse").get<std::string>();
    auto newRevision = saved.at("revision").get<std::int64_t>();
    auto materialId = saved.at("nextMaterialId").get<int>(), typeId = saved.at("nextTypeId").get<int>();
    auto orderId = saved.at("nextOrderId").get<int>(), checkId = saved.at("nextCheckId").get<int>();
    if (newRevision < 0 || materialId <= 0 || typeId <= 0 || orderId <= 0 || checkId <= 0) throw std::runtime_error("Invalid stored identifiers.");
    materials.materials.swap(newMaterials); types.swap(newTypes); store.orders.swap(newOrders); store.checks.swap(newChecks); store.movements.swap(newMovements);
    invoices.swap(newInvoices); warehouse.swap(newWarehouse); revision = newRevision; nextMaterialId = materialId; nextTypeId = typeId; store.nextOrderId = orderId; store.nextCheckId = checkId;
}

void ApiApplication::persist() {
    const auto value = snapshot().dump();
    bool transaction = false;
    try {
        sql(database, "BEGIN IMMEDIATE"); transaction = true;
        Statement statement(database, "INSERT INTO application_state(id,snapshot) VALUES(1,?) ON CONFLICT(id) DO UPDATE SET snapshot=excluded.snapshot");
        if (sqlite3_bind_text64(statement.handle, 1, value.data(), value.size(), SQLITE_TRANSIENT, SQLITE_UTF8) != SQLITE_OK || sqlite3_step(statement.handle) != SQLITE_DONE)
            throw std::runtime_error(sqlite3_errmsg(database));
        sql(database, "COMMIT"); transaction = false;
    } catch (...) { if (transaction) sqlite3_exec(database, "ROLLBACK", nullptr, nullptr, nullptr); throw; }
}

json ApiApplication::state() { std::lock_guard<std::mutex> lock(mutex); return {{"revision", revision}, {"database", frontendDatabase()}}; }

json ApiApplication::command(const json& request) {
    std::lock_guard<std::mutex> lock(mutex);
    require(request.is_object(), "Невалидна заявка.");
    const auto& expected = field(request, "revision");
    require(expected.is_number_integer() && (!expected.is_number_unsigned() || expected.get<std::uint64_t>() <= 9007199254740991ULL), "Невалидна версия на данните.");
    const auto expectedRevision = expected.get<std::int64_t>();
    require(expectedRevision >= 0 && expectedRevision <= 9007199254740991LL, "Невалидна версия на данните.");
    if (expectedRevision != revision) throw ApiError(409, "Данните са променени. Обновете екрана и опитайте отново.");
    const auto name = text(request, "command", true, 100);
    const auto& payload = field(request, "payload"); require(payload.is_object(), "Невалидни данни на командата.");
    const auto previous = snapshot();
    try {
        execute(name, payload);
        require(revision < 9007199254740991LL, "Достигната е максималната версия на данните.");
        ++revision;
        json response{{"revision", revision}, {"database", frontendDatabase()}};
        try { persist(); }
        catch (const std::exception& e) { throw ApiError(500, std::string("Данните не са записани: ") + e.what()); }
        return response;
    } catch (const ApiError&) { restore(previous); throw; }
    catch (const json::exception&) { restore(previous); throw ApiError(400, "Невалидни полета в заявката."); }
    catch (const std::invalid_argument& e) { restore(previous); throw ApiError(400, e.what()); }
    catch (const std::out_of_range&) { restore(previous); throw ApiError(400, "Записът не е намерен или липсва материал за операцията."); }
    catch (const std::logic_error& e) { restore(previous); throw ApiError(400, e.what()); }
    catch (...) { restore(previous); throw; }
}

void ApiApplication::setMaterialActive(int materialId, bool active) {
    if (!active) {
        for (const auto& entry : store.orders) {
            const auto& order = entry.second;
            if (order.status == OrderStatus::Completed || order.status == OrderStatus::Cancelled) continue;
            for (const auto& item : order.items) require(item.materialId != materialId, "Материалът участва в незавършена поръчка. Завършете или откажете поръчката преди архивиране.");
        }
        materials.deactivate(materialId);
    } else materials.activate(materialId);
}

void ApiApplication::execute(const std::string& name, const json& p) {
    if (name == "invoice.record") {
        const auto& input = field(p, "invoice"); require(input.is_object(), "Невалидна фактура.");
        require(field(p, "reviewed").is_boolean() && p.at("reviewed").get<bool>(), "Проверете извлечените данни преди записване.");
        const auto supplier = text(input, "supplier", true, 200), number = text(input, "number", true, 100);
        const auto supplierTaxId = text(input, "supplierTaxId", false, 40), date = text(input, "date", true, 10), currency = text(input, "currency", true, 3);
        require(std::regex_match(date, std::regex(R"(^[0-9]{4}-[0-9]{2}-[0-9]{2}$)")), "Посочете валидна дата на фактурата.");
        const auto occurred = parseDate(date + "T00:00:00Z");
        require(currency == "BGN" || currency == "EUR", "Поддържани валути: BGN и EUR.");
        const auto sourceName = text(input, "sourceName", false, 260), sourceHash = text(input, "sourceHash", false, 64), extractedText = text(input, "text", false, 200000);
        require(sourceHash.empty() || std::regex_match(sourceHash, std::regex("^[a-f0-9]{64}$")), "Невалиден отпечатък на документа.");
        for (const auto& old : invoices) {
            const bool sameSupplier = (!supplierTaxId.empty() && old.value("supplierTaxId", "") == supplierTaxId) || sameName(old.at("supplier").get<std::string>(), supplier);
            require(!(sameSupplier && sameName(old.at("number").get<std::string>(), number)), "Фактура с този доставчик и номер вече е записана.");
            require(sourceHash.empty() || old.value("sourceHash", "") != sourceHash, "Този документ вече е записан. Не може да се импортира повторно.");
        }
        const auto monetary = [](const json& value) {
            require(value.is_number(), "Сумата трябва да е число."); const auto n = value.get<double>();
            require(std::isfinite(n) && n >= 0 && n <= 1000000000 && std::abs(n * 100 - std::round(n * 100)) < 0.0001, "Сумите трябва да са неотрицателни и с до два знака след запетаята."); return n;
        };
        const auto total = monetary(field(input, "total"));
        const auto optionalMoney = [&](const char* key) -> json { const auto& value = field(input, key); return value.is_null() ? json(nullptr) : json(monetary(value)); };
        const auto subtotal = optionalMoney("subtotal"), tax = optionalMoney("tax");
        if (!subtotal.is_null() && !tax.is_null()) require(std::abs(subtotal.get<double>() + tax.get<double>() - total) <= 0.021, "Данъчната основа плюс ДДС не съвпада с общата сума. Проверете разчетените стойности.");
        const auto& entries = field(input, "lines"); require(entries.is_array() && !entries.empty() && entries.size() <= 1000, "Фактурата трябва да има между 1 и 1000 позиции.");
        json lines = json::array();
        for (const auto& entry : entries) {
            const auto description = text(entry, "description", true, 500), unit = text(entry, "unit", true, 30), materialCode = text(entry, "materialId", false, 30);
            const auto& q = field(entry, "quantity"); require(q.is_number(), "Невалидно количество по фактура."); const auto count = q.get<double>();
            require(std::isfinite(count) && count > 0 && count <= 1000000, "Количеството по фактура трябва да е положително.");
            const auto sheets = integer(field(entry, "stockSheets"));
            require(!materialCode.empty() || sheets == 0, "Изберете материал за добавяните листове.");
            if (!materialCode.empty()) { const auto material = materials.getById(identifier(materialCode, "MAT")); require(material.getActive(), "Материалът за доставка е архивиран."); }
            const auto priceValue = field(entry, "unitPrice"), lineValue = field(entry, "lineTotal");
            json price = nullptr;
            if (!priceValue.is_null()) {
                require(priceValue.is_number(), "Единичната цена трябва да е число."); const auto value = priceValue.get<double>();
                require(std::isfinite(value) && value >= 0 && value <= 1000000000 && std::abs(value * 10000 - std::round(value * 10000)) < 0.001, "Единичната цена трябва да има до четири знака след запетаята."); price = value;
            }
            const json lineTotal = lineValue.is_null() ? json(nullptr) : json(monetary(lineValue));
            lines.push_back({{"description", description}, {"unit", unit}, {"quantity", count}, {"materialId", materialCode}, {"stockSheets", sheets}, {"unitPrice", price}, {"lineTotal", lineTotal}});
        }
        require(invoices.size() < 2147483646, "Няма свободни идентификатори за фактури.");
        const auto invoiceId = id("DOC", static_cast<int>(invoices.size()) + 1);
        json movementIds = json::array();
        for (const auto& line : lines) if (line.at("stockSheets").get<int>() > 0) {
            stock.addDelivery(identifier(line.at("materialId").get<std::string>(), "MAT"), line.at("stockSheets").get<int>(), "Фактура " + number + " / " + supplier + ": " + line.at("description").get<std::string>(), occurred);
            movementIds.push_back(id("MOV", store.movements.back().id));
        }
        invoices.push_back({{"id", invoiceId}, {"supplier", supplier}, {"supplierTaxId", supplierTaxId}, {"number", number}, {"date", date}, {"currency", currency}, {"subtotal", subtotal}, {"tax", tax}, {"total", total}, {"sourceName", sourceName}, {"sourceHash", sourceHash}, {"text", extractedText}, {"lines", lines}, {"movementIds", movementIds}, {"created", iso(std::time(nullptr))}});
    } else if (name == "material.save") {
        const auto& m = field(p, "material"); require(m.is_object(), "Невалиден материал.");
        auto materialName = text(m, "name", true, 200), description = text(m, "description"), type = text(m, "type", true, 200);
        int typeId = 0; for (const auto& t : types) if (t.second == type) typeId = t.first;
        require(typeId > 0, "Изберете съществуващ вид материал.");
        auto width = dimension(field(m, "width")), height = dimension(field(m, "height")), thickness = dimension(field(m, "thickness"));
        const auto minimum = integer(field(m, "minimum"));
        const auto& activeValue = field(m, "active"); require(activeValue.is_boolean(), "Невалидна активност на материала.");
        const bool active = activeValue.get<bool>();
        const bool existing = p.contains("id"); const int materialId = existing ? idField(p, "id", "MAT") : nextMaterialId;
        for (const auto& material : materials.materials) require(material.getId() == materialId || !sameName(material.getName(), materialName), "Вече съществува материал с това име.");
        if (existing) {
            const auto old = materials.getById(materialId); const auto size = old.getMeasurements();
            require(size.widthMm == width && size.heightMm == height && size.thicknessMm == thickness && old.getMaterialTypeId() == typeId, "Размерите и видът на съществуващ материал не могат да се променят.");
            if (old.getActive() != active) setMaterialActive(materialId, active);
            materials.update(materialId, materialName, description, minimum);
        } else {
            require(nextMaterialId < 2147483647, "Няма свободни идентификатори.");
            materials.add(Material(materialId, materialName, description, {width, height, thickness}, typeId, active, minimum)); ++nextMaterialId;
        }
    } else if (name == "material.toggle") {
        const auto materialId = idField(p, "id", "MAT"); setMaterialActive(materialId, !materials.getById(materialId).getActive());
    } else if (name == "order.save") {
        auto customer = text(p, "customer", true, 200), notes = text(p, "notes");
        const auto& entries = field(p, "items"); require(entries.is_array() && !entries.empty() && entries.size() <= 1000, "Поръчката трябва да съдържа между 1 и 1000 детайла.");
        std::vector<OrderItem> items;
        for (const auto& item : entries) items.push_back({idField(item, "materialId", "MAT"), dimension(field(item, "width")), dimension(field(item, "height")), integer(field(item, "quantity"), true), ""});
        if (p.contains("id")) orders.update(idField(p, "id", "ORD"), customer, items, notes); else orders.create(customer, items, notes);
    } else if (name == "order.status") {
        const auto orderId = idField(p, "id", "ORD"); const auto status = text(p, "status", true, 30);
        if (status == "confirmed") orders.confirm(orderId);
        else if (status == "production") orders.startProduction(orderId);
        else if (status == "cancelled") orders.cancel(orderId);
        else if (status == "completed") {
            const auto& value = field(p, "used"); require(value.is_object(), "Посочете реалното изразходване за всички материали.");
            std::map<int, int> used;
            for (auto it = value.begin(); it != value.end(); ++it) require(used.emplace(identifier(it.key(), "MAT"), integer(it.value())).second, "Дублиран материал.");
            orders.complete(orderId, used);
        } else throw ApiError(400, "Невалиден статус на поръчка.");
    } else if (name == "stock.change") {
        const auto materialId = idField(p, "materialId", "MAT"), amount = integer(field(p, "amount"));
        auto type = text(p, "type", true, 30), reason = text(p, "reason", true);
        const auto date = p.contains("date") ? parseDate(text(p, "date", true, 50)) : std::time(nullptr);
        if (type == "delivery") stock.addDelivery(materialId, amount, reason, date);
        else if (type == "correction") { stock.adjustStock(materialId, amount, reason); store.movements.back().occurredAt = date; }
        else throw ApiError(400, "Невалиден вид складово движение.");
    } else if (name == "check.save") {
        auto notes = text(p, "notes"); const auto& entries = field(p, "counts");
        require(entries.is_object() && !entries.empty() && entries.size() <= 10000, "Въведете поне едно преброено количество.");
        std::map<int, int> counts;
        for (auto it = entries.begin(); it != entries.end(); ++it) { const auto materialId = identifier(it.key(), "MAT"); materials.getById(materialId); require(counts.emplace(materialId, integer(it.value())).second, "Дублиран материал."); }
        int checkId;
        if (p.contains("id")) {
            checkId = idField(p, "id", "INV"); auto& check = store.checks.at(checkId);
            require(check.status == InventoryCheckStatus::Draft, "Инвентаризацията вече е потвърдена."); check.notes = notes; check.items.clear();
        } else checkId = checks.create(notes);
        for (const auto& count : counts) checks.recordCount(checkId, count.first, count.second);
    } else if (name == "check.confirm") {
        checks.confirm(idField(p, "id", "INV"));
    } else if (name == "settings.warehouse") {
        warehouse = text(p, "name", true, 200);
    } else if (name == "type.add") {
        auto type = text(p, "name", true, 200);
        for (const auto& t : types) require(!sameName(type, t.second), "Видът материал вече съществува.");
        require(nextTypeId < 2147483647, "Няма свободни идентификатори."); types.emplace(nextTypeId++, type);
    } else if (name == "type.remove") {
        auto type = text(p, "name", true, 200); int typeId = 0;
        for (const auto& t : types) if (t.second == type) typeId = t.first;
        require(typeId > 0, "Видът материал не съществува.");
        for (const auto& m : materials.materials) require(m.getMaterialTypeId() != typeId, "Видът се използва от материал и не може да бъде изтрит."); types.erase(typeId);
    } else throw ApiError(400, "Непозната команда.");
}
