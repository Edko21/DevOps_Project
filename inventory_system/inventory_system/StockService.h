#pragma once
#include "InventoryStore.h"
#include "MaterialService.h"

class StockService {
public:
    StockService(InventoryStore& store, const MaterialService& materials)
        : store(store), materials(materials) {}
    StockBalance getBalance(int materialId) const;
    AvailabilityResult checkAvailability(int materialId, int requiredQuantity) const;
    void addDelivery(int materialId, int quantity, const std::string& note = "",
        std::time_t occurredAt = std::time(nullptr));
    void adjustStock(int materialId, int newQuantity, const std::string& reason);
    std::vector<StockMovement> getMovementHistory(int materialId = 0, int orderId = 0) const;
private:
    friend class OrderService;
    friend class InventoryCheckService;
    friend class DashboardService;
    InventoryStore& store;
    const MaterialService& materials;
    StockBalance balanceUnlocked(int materialId) const;
    StockMovement makeMovement(int materialId, int previous, int next,
        StockMovementType type, int orderId, const std::string& reason,
        std::time_t occurredAt, int movementId) const;
};
