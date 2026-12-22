#pragma once
#include "StockService.h"

class InventoryCheckService {
public:
    InventoryCheckService(InventoryStore& store, const MaterialService& materials)
        : store(store), stock(store, materials) {}
    int create(const std::string& notes = "");
    void recordCount(int checkId, int materialId, int countedQuantity);
    void confirm(int checkId);
    InventoryCheck getById(int checkId) const;
private:
    InventoryStore& store;
    StockService stock;
};
