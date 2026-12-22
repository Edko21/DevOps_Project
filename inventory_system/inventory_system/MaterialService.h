#pragma once

#include <vector>
#include "Material.h"

// Stores materials in memory. Persistence can be added later.
class MaterialService {
public:
    MaterialService() = default;

    void add(const Material& material);
    Material getById(int id) const;
    std::vector<Material> getAll() const;
    std::vector<Material> getActiveMaterials() const;
    void update(int id, const std::string& name,
        const std::string& description, int minStock);
    void activate(int id);
    void deactivate(int id);

private:
    friend class ApiApplication;
    Material& findById(int id);
    std::vector<Material> materials;
};
