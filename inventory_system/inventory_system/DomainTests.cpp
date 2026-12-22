#include "OrderService.h"
#include "InventoryCheckService.h"
#include "DashboardService.h"
#include "AuthService.h"
#include <cassert>
#include <iostream>

template<class F> void rejects(F action) {
    bool thrown = false;
    try { action(); } catch (const std::exception&) { thrown = true; }
    assert(thrown);
}

int main() {
    MaterialService materials;
    materials.add(Material(1, "Sheet A", "", {1200, 2500, 12.5}, 1, true, 5));
    materials.add(Material(2, "Sheet B", "", {1200, 2500, 12.5}, 1, true, 5));
    InventoryStore store;
    StockService stock(store, materials);
    OrderService orders(store, materials);
    InventoryCheckService checks(store, materials);
    DashboardService dashboard(store, materials);
    stock.addDelivery(1, 10);
    stock.addDelivery(2, 2);
    rejects([&] { stock.addDelivery(1, -1); });
    rejects([&] { orders.create("", {{1, 1200, 2500, 1, ""}}); });
    rejects([&] { orders.create("Client", {{1, 3000, 3000, 1, ""}}); });
    const int first = orders.create("Client", {{1, 1200, 2500, 4, ""}});
    assert(stock.getBalance(1).reservedQuantity == 0);
    orders.confirm(first);
    orders.confirm(first);
    assert(stock.getBalance(1).reservedQuantity == 4);
    const int second = orders.create("Other", {{1, 1200, 2500, 6, ""}});
    orders.confirm(second);
    rejects([&] { orders.complete(first, {{1, 5}}); });
    assert(stock.getBalance(1).physicalQuantity == 10);
    orders.update(first, "Client", {{1, 1200, 2500, 4, ""}});
    rejects([&] { orders.update(first, "Client", {{1, 1200, 2500, 5, ""}}); });
    assert(orders.getById(first).materials.front().reservedQuantity == 4);
    orders.startProduction(first);
    orders.complete(first, {{1, 3}});
    const auto historySize = stock.getMovementHistory().size();
    orders.complete(first, {{1, 3}});
    assert(stock.getMovementHistory().size() == historySize);
    assert(stock.getBalance(1).physicalQuantity == 7);
    rejects([&] { orders.complete(first, {{1, 2}}); });
    rejects([&] { orders.cancel(first); });
    rejects([&] { stock.adjustStock(1, 5, "Damage"); });
    orders.cancel(second);
    assert(stock.getBalance(1).reservedQuantity == 0);
    // Failure on the second material must not reserve the first one.
    const int multi = orders.create("Multi", {{1, 1200, 2500, 2, ""}, {2, 1200, 2500, 3, ""}});
    rejects([&] { orders.confirm(multi); });
    assert(stock.getBalance(1).reservedQuantity == 0);
    stock.addDelivery(2, 2);
    orders.confirm(multi);
    rejects([&] { orders.complete(multi, {{1, 2}, {2, 5}}); });
    assert(stock.getBalance(1).physicalQuantity == 7);
    assert(orders.getById(multi).status == OrderStatus::Confirmed);
    orders.cancel(multi);
    const int check = checks.create("Monthly count");
    checks.recordCount(check, 1, 6);
    stock.addDelivery(1, 1);
    stock.adjustStock(1, 7, "Restore count");
    rejects([&] { checks.confirm(check); });
    checks.recordCount(check, 1, 6);
    checks.confirm(check);
    checks.confirm(check);
    assert(stock.getBalance(1).physicalQuantity == 6);
    rejects([&] { checks.recordCount(check, 1, 5); });
    assert(!dashboard.getSummary().balances.empty());
    rejects([&] { AuthService invalid({}, {}); });
    std::cout << "All domain tests passed.\n";
}
