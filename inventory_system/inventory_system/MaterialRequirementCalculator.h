#pragma once
#include "DomainModels.h"
#include "MaterialService.h"

class MaterialRequirementCalculator {
public:
    explicit MaterialRequirementCalculator(const MaterialService& materials) : materials(materials) {}
    // Area-based estimate, NOT a cutting plan. Rotation is allowed.
    std::vector<OrderMaterial> calculate(const std::vector<OrderItem>& items) const;
private:
    const MaterialService& materials;
};
