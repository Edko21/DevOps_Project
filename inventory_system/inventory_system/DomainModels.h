#pragma once

#include <ctime>
#include <string>
#include <vector>

// These are data snapshots. Services own and validate the stored state.
enum class OrderStatus { New, Confirmed, InProduction, Completed, Cancelled };
enum class StockMovementType { Delivery, OrderUsage, Correction, Inventory };
enum class InventoryCheckStatus { Draft, Confirmed };

struct MaterialType {
    int id;
    std::string name;
    std::string description;
};

struct OrderItem {
    int materialId;
    double widthMm;
    double heightMm;
    int quantity;
    std::string notes;
};

struct OrderMaterial {
    int materialId;
    int requiredQuantity = 0;
    int reservedQuantity = 0;
    int usedQuantity = 0;
};

struct Order {
    int id = 0;
    std::string orderNumber;
    std::string customerName;
    OrderStatus status = OrderStatus::New;
    std::time_t createdAt = 0;
    std::time_t completedAt = 0;
    std::string notes;
    std::vector<OrderItem> items;
    std::vector<OrderMaterial> materials;
};

struct StockMovement {
    int id;
    int materialId;
    int orderId; // 0 when unrelated to an order.
    StockMovementType type;
    int quantityDelta;
    int previousQuantity;
    int newQuantity;
    std::time_t occurredAt;
    std::time_t createdAt;
    std::string reason;
};

struct StockBalance {
    int materialId;
    int physicalQuantity;
    int reservedQuantity;
    int minStock;
    int getAvailableQuantity() const { return physicalQuantity - reservedQuantity; }
    bool isLowStock() const { return getAvailableQuantity() < minStock; }
};

struct AvailabilityResult {
    int materialId;
    int requiredQuantity;
    int availableQuantity;
    int getMissingQuantity() const {
        return requiredQuantity > availableQuantity ? requiredQuantity - availableQuantity : 0;
    }
};

struct InventoryCheckItem {
    int materialId;
    int systemQuantity;
    int countedQuantity;
    int stockMovementId = 0;
    int lastMovementIdAtCount = 0;
    int getDifference() const { return countedQuantity - systemQuantity; }
};

struct InventoryCheck {
    int id = 0;
    InventoryCheckStatus status = InventoryCheckStatus::Draft;
    std::time_t createdAt = 0;
    std::time_t confirmedAt = 0;
    std::string notes;
    std::vector<InventoryCheckItem> items;
};

struct User {
    int id;
    std::string username;
    std::string passwordHash;
    bool isActive = true;
};

struct DashboardSummary {
    int activeOrders = 0;
    int ordersInProduction = 0;
    std::vector<StockBalance> balances;
    std::vector<StockBalance> lowStockMaterials;
    std::vector<Order> recentOrders;
};
