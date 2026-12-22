#pragma once
#include "DomainModels.h"
#include <map>
#include <mutex>

// Share ONE store between services. It provides atomic in-memory operations.
class InventoryStore {
    friend class ApiApplication;
    friend class StockService;
    friend class OrderService;
    friend class InventoryCheckService;
    friend class DashboardService;
    std::mutex mutex;
    std::map<int, Order> orders;
    std::map<int, InventoryCheck> checks;
    std::vector<StockMovement> movements;
    int nextOrderId = 1;
    int nextCheckId = 1;
};
