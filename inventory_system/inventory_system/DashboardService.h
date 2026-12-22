#pragma once
#include "StockService.h"

class DashboardService {
public:
    DashboardService(InventoryStore& store, const MaterialService& materials)
        : store(store), materials(materials), stock(store, materials) {}
    DashboardSummary getSummary() const;
private:
    InventoryStore& store;
    const MaterialService& materials;
    StockService stock;
};
