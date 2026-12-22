#include "OrderService.h"
#include "InventoryCheckService.h"
#include "DashboardService.h"
#include "sqlite/sqlite3.h"

#include <iostream>
#include <stdexcept>

void printBalance(const StockService& stock, int materialId)
{
    const auto balance = stock.getBalance(materialId);
    std::cout << "Physical: " << balance.physicalQuantity
              << " | Reserved: " << balance.reservedQuantity
              << " | Available: " << balance.getAvailableQuantity()
              << " | Low stock: " << (balance.isLowStock() ? "yes" : "no") << '\n';
}

void check(bool condition, const char* message)
{
    if (!condition) throw std::runtime_error(message);
    std::cout << "[PASS] " << message << '\n';
}

int main()
{
    std::cout << "SQLite version: " << sqlite3_libversion() << '\n';
    try {
        MaterialService materials;
        materials.add(Material(1, "Standard plasterboard", "Demo material",
            Measurements{1200, 2500, 12.5}, 1, true, 8));

        // All services must share the same store and material catalog.
        InventoryStore store;
        StockService stock(store, materials);
        OrderService orders(store, materials);
        InventoryCheckService inventory(store, materials);
        DashboardService dashboard(store, materials);

        std::cout << "1. Receive 10 sheets\n";
        stock.addDelivery(1, 10, "Initial delivery");
        printBalance(stock, 1);
        check(stock.getBalance(1).physicalQuantity == 10, "Delivery increases stock");

        std::cout << "\n2. Create an order for 4 full sheets\n";
        const int orderId = orders.create("Ivan Petrov",
            {{1, 1200, 2500, 4, "Full sheets"}}, "Demo order");
        const auto order = orders.getById(orderId);
        std::cout << "Order: " << order.orderNumber
                  << " | Estimated sheets: " << order.materials.front().requiredQuantity << '\n';
        check(stock.getBalance(1).reservedQuantity == 0, "New order does not reserve stock");

        std::cout << "\n3. Confirm the order\n";
        orders.confirm(orderId);
        printBalance(stock, 1);
        check(stock.getBalance(1).getAvailableQuantity() == 6, "Confirmation reserves 4 sheets");

        std::cout << "\n4. Try reserving more than the free stock\n";
        const int tooLarge = orders.create("Another customer", {{1, 1200, 2500, 7, ""}});
        bool rejected = false;
        try {
            orders.confirm(tooLarge);
        } catch (const std::invalid_argument& error) {
            rejected = true;
            std::cout << "Expected error: " << error.what() << '\n';
        }
        check(rejected, "Insufficient stock is rejected");
        check(stock.getBalance(1).reservedQuantity == 4, "Failed confirmation leaves stock unchanged");
        orders.cancel(tooLarge);

        std::cout << "\n5. Start production and complete using 4 sheets\n";
        orders.startProduction(orderId);
        orders.complete(orderId, {{1, 4}});
        printBalance(stock, 1);
        check(stock.getBalance(1).physicalQuantity == 6 &&
              stock.getBalance(1).reservedQuantity == 0, "Completion deducts usage and releases reservation");
        const auto movementCount = stock.getMovementHistory().size();
        orders.complete(orderId, {{1, 4}});
        check(stock.getMovementHistory().size() == movementCount, "Repeated completion does not deduct twice");

        std::cout << "\n6. Confirm and cancel another order\n";
        const int cancelled = orders.create("Maria Ivanova", {{1, 1200, 2500, 2, ""}});
        orders.confirm(cancelled);
        printBalance(stock, 1);
        orders.cancel(cancelled);
        check(stock.getBalance(1).reservedQuantity == 0 &&
              stock.getBalance(1).physicalQuantity == 6, "Cancellation only releases the reservation");

        std::cout << "\n7. Inventory count: 5 sheets instead of 6\n";
        const int checkId = inventory.create("Demo count");
        inventory.recordCount(checkId, 1, 5);
        inventory.confirm(checkId);
        printBalance(stock, 1);
        check(stock.getBalance(1).physicalQuantity == 5, "Inventory confirmation corrects stock");

        std::cout << "\n8. Movement history\n";
        for (const auto& movement : stock.getMovementHistory(1)) {
            std::cout << '#' << movement.id << " | Change: " << movement.quantityDelta
                      << " | " << movement.previousQuantity << " -> " << movement.newQuantity
                      << " | " << movement.reason << '\n';
        }

        const auto summary = dashboard.getSummary();
        std::cout << "\n9. Dashboard\nActive orders: " << summary.activeOrders
                  << "\nOrders in production: " << summary.ordersInProduction
                  << "\nLow-stock materials: " << summary.lowStockMaterials.size() << '\n';
        check(summary.activeOrders == 0 && summary.lowStockMaterials.size() == 1,
              "Dashboard reflects the final state");
        std::cout << "\nAll demo checks passed. Data is stored in memory only.\n";
        return 0;
    } catch (const std::exception& error) {
        std::cerr << "Test failed: " << error.what() << '\n';
        return 1;
    }
}
