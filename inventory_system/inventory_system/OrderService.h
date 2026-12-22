#pragma once
#include "StockService.h"
#include "MaterialRequirementCalculator.h"
#include <map>

class OrderService {
public:
    OrderService(InventoryStore& store, const MaterialService& materials)
        : store(store), stock(store, materials), calculator(materials) {}
    int create(const std::string& customerName, const std::vector<OrderItem>& items,
        const std::string& notes = "");
    Order getById(int id) const;
    std::vector<Order> getAll() const;
    std::vector<Order> filter(OrderStatus status, const std::string& customer = "",
        const std::string& number = "", std::time_t from = 0, std::time_t to = 0) const;
    void update(int id, const std::string& customerName,
        const std::vector<OrderItem>& items, const std::string& notes = "");
    void confirm(int id);
    void startProduction(int id);
    void complete(int id, const std::map<int, int>& actualUsage);
    void cancel(int id);
private:
    InventoryStore& store;
    StockService stock;
    MaterialRequirementCalculator calculator;
};
