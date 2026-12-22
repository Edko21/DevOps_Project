#include "OrderService.h"
#include "InventoryCheckService.h"
#include "DashboardService.h"
#include "AuthService.h"
#include <algorithm>
#include <cmath>
#include <limits>
#include <stdexcept>
#include <utility>

namespace {
void requireText(const std::string& text) {
    if (text.find_first_not_of(" \t\r\n\f\v") == std::string::npos)
        throw std::invalid_argument("A required text field is empty.");
}
int checkedQuantity(long long value) {
    if (value < 0 || value > (std::numeric_limits<int>::max)())
        throw std::invalid_argument("Quantity is outside the supported range.");
    return static_cast<int>(value);
}
int nextMovementId(const std::vector<StockMovement>& movements) {
    return checkedQuantity(static_cast<long long>(movements.size()) + 1);
}
bool isActive(OrderStatus status) {
    return status == OrderStatus::Confirmed || status == OrderStatus::InProduction;
}
}

std::vector<OrderMaterial> MaterialRequirementCalculator::calculate(const std::vector<OrderItem>& items) const {
    if (items.empty()) throw std::invalid_argument("An order must contain items.");
    std::map<int, long double> areas;
    for (const auto& item : items) {
        const auto material = materials.getById(item.materialId);
        if (!material.getActive()) throw std::invalid_argument("Material is inactive.");
        const auto size = material.getMeasurements();
        if (!std::isfinite(item.widthMm) || !std::isfinite(item.heightMm) ||
            item.widthMm <= 0 || item.heightMm <= 0 || item.quantity <= 0)
            throw std::invalid_argument("Item dimensions and quantity must be positive.");
        if (!((item.widthMm <= size.widthMm && item.heightMm <= size.heightMm) ||
            (item.heightMm <= size.widthMm && item.widthMm <= size.heightMm)))
            throw std::invalid_argument("Item does not fit on a standard sheet.");
        areas[item.materialId] += (static_cast<long double>(item.widthMm) / size.widthMm) *
            (static_cast<long double>(item.heightMm) / size.heightMm) * item.quantity;
    }
    std::vector<OrderMaterial> result;
    for (const auto& area : areas) {
        const auto sheets = std::ceil(area.second);
        if (!std::isfinite(sheets) || sheets > (std::numeric_limits<int>::max)())
            throw std::invalid_argument("Required quantity is too large.");
        result.push_back({area.first, (std::max)(1, static_cast<int>(sheets)), 0, 0});
    }
    return result;
}

StockBalance StockService::balanceUnlocked(int materialId) const {
    const auto material = materials.getById(materialId);
    long long physical = 0, reserved = 0;
    for (const auto& movement : store.movements)
        if (movement.materialId == materialId) physical += movement.quantityDelta;
    for (const auto& entry : store.orders)
        if (isActive(entry.second.status))
            for (const auto& usage : entry.second.materials)
                if (usage.materialId == materialId) reserved += usage.reservedQuantity;
    return {materialId, checkedQuantity(physical), checkedQuantity(reserved), material.getMinStock()};
}

StockBalance StockService::getBalance(int materialId) const {
    std::lock_guard<std::mutex> lock(store.mutex);
    return balanceUnlocked(materialId);
}

AvailabilityResult StockService::checkAvailability(int materialId, int requiredQuantity) const {
    checkedQuantity(requiredQuantity);
    const auto balance = getBalance(materialId);
    return {materialId, requiredQuantity, balance.getAvailableQuantity()};
}

StockMovement StockService::makeMovement(int materialId, int previous, int next,
    StockMovementType type, int orderId, const std::string& reason,
    std::time_t occurredAt, int movementId) const {
    return {movementId, materialId, orderId, type, next - previous, previous, next,
        occurredAt, std::time(nullptr), reason};
}

void StockService::addDelivery(int materialId, int quantity, const std::string& note, std::time_t occurredAt) {
    if (quantity <= 0) throw std::invalid_argument("Delivery quantity must be positive.");
    std::lock_guard<std::mutex> lock(store.mutex);
    if (!materials.getById(materialId).getActive()) throw std::invalid_argument("Material is inactive.");
    const auto balance = balanceUnlocked(materialId);
    const int next = checkedQuantity(static_cast<long long>(balance.physicalQuantity) + quantity);
    store.movements.push_back(makeMovement(materialId, balance.physicalQuantity, next,
        StockMovementType::Delivery, 0, note, occurredAt, nextMovementId(store.movements)));
}

void StockService::adjustStock(int materialId, int newQuantity, const std::string& reason) {
    requireText(reason);
    checkedQuantity(newQuantity);
    std::lock_guard<std::mutex> lock(store.mutex);
    const auto balance = balanceUnlocked(materialId);
    if (newQuantity < balance.reservedQuantity)
        throw std::invalid_argument("Release affected reservations before reducing stock below them.");
    store.movements.push_back(makeMovement(materialId, balance.physicalQuantity, newQuantity,
        StockMovementType::Correction, 0, reason, std::time(nullptr), nextMovementId(store.movements)));
}

std::vector<StockMovement> StockService::getMovementHistory(int materialId, int orderId) const {
    std::lock_guard<std::mutex> lock(store.mutex);
    std::vector<StockMovement> result;
    for (const auto& movement : store.movements)
        if ((!materialId || movement.materialId == materialId) && (!orderId || movement.orderId == orderId))
            result.push_back(movement);
    return result;
}

int OrderService::create(const std::string& customerName, const std::vector<OrderItem>& items, const std::string& notes) {
    requireText(customerName);
    std::lock_guard<std::mutex> lock(store.mutex);
    Order order;
    order.id = store.nextOrderId;
    const int next = checkedQuantity(static_cast<long long>(order.id) + 1);
    order.orderNumber = "ORD-" + std::to_string(order.id);
    order.customerName = customerName;
    order.createdAt = std::time(nullptr);
    order.notes = notes;
    order.items = items;
    order.materials = calculator.calculate(items);
    store.orders.emplace(order.id, order);
    store.nextOrderId = next;
    return order.id;
}

Order OrderService::getById(int id) const {
    std::lock_guard<std::mutex> lock(store.mutex);
    return store.orders.at(id);
}

std::vector<Order> OrderService::getAll() const {
    std::lock_guard<std::mutex> lock(store.mutex);
    std::vector<Order> result;
    for (const auto& entry : store.orders) result.push_back(entry.second);
    return result;
}

std::vector<Order> OrderService::filter(OrderStatus status, const std::string& customer,
    const std::string& number, std::time_t from, std::time_t to) const {
    std::vector<Order> result;
    for (const auto& order : getAll())
        if (order.status == status && order.customerName.find(customer) != std::string::npos &&
            order.orderNumber.find(number) != std::string::npos && order.createdAt >= from &&
            (!to || order.createdAt <= to)) result.push_back(order);
    return result;
}

void OrderService::update(int id, const std::string& customerName,
    const std::vector<OrderItem>& items, const std::string& notes) {
    requireText(customerName);
    std::lock_guard<std::mutex> lock(store.mutex);
    auto& stored = store.orders.at(id);
    if (stored.status != OrderStatus::New && stored.status != OrderStatus::Confirmed)
        throw std::logic_error("Only new or confirmed orders can be edited.");
    Order updated = stored;
    updated.customerName = customerName;
    updated.notes = notes;
    updated.items = items;
    updated.materials = calculator.calculate(items);
    if (stored.status == OrderStatus::Confirmed) {
        for (auto& usage : updated.materials) {
            int ownReservation = 0;
            for (const auto& old : stored.materials)
                if (old.materialId == usage.materialId) ownReservation = old.reservedQuantity;
            const auto balance = stock.balanceUnlocked(usage.materialId);
            if (usage.requiredQuantity > balance.getAvailableQuantity() + ownReservation)
                throw std::invalid_argument("Not enough free material.");
            usage.reservedQuantity = usage.requiredQuantity;
        }
    }
    std::swap(stored, updated);
}

void OrderService::confirm(int id) {
    std::lock_guard<std::mutex> lock(store.mutex);
    auto& order = store.orders.at(id);
    if (order.status == OrderStatus::Confirmed) return;
    if (order.status != OrderStatus::New) throw std::logic_error("Order cannot be confirmed.");
    for (const auto& usage : order.materials) {
        if (!stock.materials.getById(usage.materialId).getActive()) throw std::invalid_argument("Material is inactive.");
        if (stock.balanceUnlocked(usage.materialId).getAvailableQuantity() < usage.requiredQuantity)
            throw std::invalid_argument("Not enough free material.");
    }
    for (auto& usage : order.materials) usage.reservedQuantity = usage.requiredQuantity;
    order.status = OrderStatus::Confirmed;
}

void OrderService::startProduction(int id) {
    std::lock_guard<std::mutex> lock(store.mutex);
    auto& order = store.orders.at(id);
    if (order.status == OrderStatus::InProduction) return;
    if (order.status != OrderStatus::Confirmed) throw std::logic_error("Confirm the order first.");
    order.status = OrderStatus::InProduction;
}

void OrderService::complete(int id, const std::map<int, int>& actualUsage) {
    std::lock_guard<std::mutex> lock(store.mutex);
    auto& stored = store.orders.at(id);
    if (actualUsage.size() != stored.materials.size()) throw std::invalid_argument("Provide actual usage for every material.");
    if (stored.status == OrderStatus::Completed) {
        for (const auto& usage : stored.materials)
            if (actualUsage.at(usage.materialId) != usage.usedQuantity)
                throw std::logic_error("Order is already completed with different usage.");
        return;
    }
    if (!isActive(stored.status)) throw std::logic_error("Order must be confirmed before completion.");
    Order updated = stored;
    auto movements = store.movements;
    for (auto& usage : updated.materials) {
        const int used = actualUsage.at(usage.materialId);
        checkedQuantity(used);
        const auto balance = stock.balanceUnlocked(usage.materialId);
        if (used > balance.getAvailableQuantity() + usage.reservedQuantity)
            throw std::invalid_argument("Actual usage would consume another order's reservation.");
        if (used > 0) movements.push_back(stock.makeMovement(usage.materialId, balance.physicalQuantity,
            balance.physicalQuantity - used, StockMovementType::OrderUsage, id, "Order completed",
            std::time(nullptr), nextMovementId(movements)));
        usage.usedQuantity = used;
        usage.reservedQuantity = 0;
    }
    updated.status = OrderStatus::Completed;
    updated.completedAt = std::time(nullptr);
    store.movements.swap(movements);
    std::swap(stored, updated);
}

void OrderService::cancel(int id) {
    std::lock_guard<std::mutex> lock(store.mutex);
    auto& order = store.orders.at(id);
    if (order.status == OrderStatus::Cancelled) return;
    if (order.status == OrderStatus::Completed) throw std::logic_error("Completed orders cannot be cancelled.");
    for (auto& usage : order.materials) usage.reservedQuantity = 0;
    order.status = OrderStatus::Cancelled;
}

int InventoryCheckService::create(const std::string& notes) {
    std::lock_guard<std::mutex> lock(store.mutex);
    InventoryCheck check;
    check.id = store.nextCheckId;
    const int next = checkedQuantity(static_cast<long long>(check.id) + 1);
    check.createdAt = std::time(nullptr);
    check.notes = notes;
    store.checks.emplace(check.id, check);
    store.nextCheckId = next;
    return check.id;
}

void InventoryCheckService::recordCount(int checkId, int materialId, int countedQuantity) {
    checkedQuantity(countedQuantity);
    std::lock_guard<std::mutex> lock(store.mutex);
    auto& check = store.checks.at(checkId);
    if (check.status != InventoryCheckStatus::Draft) throw std::logic_error("Inventory check is already confirmed.");
    const auto balance = stock.balanceUnlocked(materialId);
    int lastMovementId = 0;
    for (const auto& movement : store.movements)
        if (movement.materialId == materialId) lastMovementId = movement.id;
    for (auto& item : check.items) if (item.materialId == materialId) {
        item.systemQuantity = balance.physicalQuantity;
        item.countedQuantity = countedQuantity;
        item.lastMovementIdAtCount = lastMovementId;
        return;
    }
    check.items.push_back({materialId, balance.physicalQuantity, countedQuantity, 0, lastMovementId});
}

InventoryCheck InventoryCheckService::getById(int checkId) const {
    std::lock_guard<std::mutex> lock(store.mutex);
    return store.checks.at(checkId);
}

void InventoryCheckService::confirm(int checkId) {
    std::lock_guard<std::mutex> lock(store.mutex);
    auto& stored = store.checks.at(checkId);
    if (stored.status == InventoryCheckStatus::Confirmed) return;
    if (stored.items.empty()) throw std::logic_error("Inventory check has no counts.");
    InventoryCheck updated = stored;
    auto movements = store.movements;
    for (auto& item : updated.items) {
        const auto balance = stock.balanceUnlocked(item.materialId);
        if (balance.physicalQuantity != item.systemQuantity)
            throw std::logic_error("Stock changed since counting. Recount the material.");
        // Reject even when intervening movements happen to cancel each other out.
        for (const auto& movement : store.movements)
            if (movement.materialId == item.materialId && movement.id > item.lastMovementIdAtCount)
                throw std::logic_error("Stock moved since counting. Recount the material.");
        if (item.countedQuantity < balance.reservedQuantity)
            throw std::logic_error("Release affected reservations before confirming this shortage.");
        item.stockMovementId = nextMovementId(movements);
        movements.push_back(stock.makeMovement(item.materialId, balance.physicalQuantity, item.countedQuantity,
            StockMovementType::Inventory, 0, "Inventory check " + std::to_string(checkId),
            std::time(nullptr), item.stockMovementId));
    }
    updated.status = InventoryCheckStatus::Confirmed;
    updated.confirmedAt = std::time(nullptr);
    store.movements.swap(movements);
    std::swap(stored, updated);
}

DashboardSummary DashboardService::getSummary() const {
    std::lock_guard<std::mutex> lock(store.mutex);
    DashboardSummary result;
    for (const auto& material : materials.getAll()) {
        const auto balance = stock.balanceUnlocked(material.getId());
        result.balances.push_back(balance);
        if (material.getActive() && balance.isLowStock()) result.lowStockMaterials.push_back(balance);
    }
    for (const auto& entry : store.orders) {
        if (entry.second.status == OrderStatus::New || isActive(entry.second.status)) ++result.activeOrders;
        if (entry.second.status == OrderStatus::InProduction) ++result.ordersInProduction;
    }
    for (auto it = store.orders.rbegin(); it != store.orders.rend() && result.recentOrders.size() < 5; ++it)
        result.recentOrders.push_back(it->second);
    return result;
}

AuthService::AuthService(PasswordHasher hasher, PasswordVerifier verifier)
    : hasher(std::move(hasher)), verifier(std::move(verifier)) {
    if (!this->hasher || !this->verifier) throw std::invalid_argument("Password hashing and verification are required.");
}

int AuthService::registerUser(const std::string& username, const std::string& password) {
    requireText(username);
    requireText(password);
    for (const auto& entry : users)
        if (entry.second.username == username) throw std::invalid_argument("Username already exists.");
    const auto hash = hasher(password);
    if (hash.empty() || hash == password) throw std::logic_error("Password provider did not return a valid hash.");
    const int id = nextId;
    const int next = checkedQuantity(static_cast<long long>(id) + 1);
    users.emplace(id, User{id, username, hash, true});
    nextId = next;
    return id;
}

int AuthService::login(const std::string& username, const std::string& password) const {
    for (const auto& entry : users)
        if (entry.second.username == username && entry.second.isActive && verifier(password, entry.second.passwordHash))
            return entry.first;
    throw std::invalid_argument("Invalid credentials.");
}

void AuthService::deactivate(int userId) { users.at(userId).isActive = false; }
