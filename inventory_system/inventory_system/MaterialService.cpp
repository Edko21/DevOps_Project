#include "MaterialService.h"

#include <stdexcept>

void MaterialService::add(const Material& material)
{
    for (const Material& existing : materials) {
        if (existing.getId() == material.getId()) {
            throw std::invalid_argument("A material with this ID already exists.");
        }
    }
    materials.push_back(material);
}

Material MaterialService::getById(int id) const
{
    for (const Material& material : materials) {
        if (material.getId() == id) {
            return material;
        }
    }
    throw std::out_of_range("Material not found.");
}

std::vector<Material> MaterialService::getAll() const
{
    return materials;
}

std::vector<Material> MaterialService::getActiveMaterials() const
{
    std::vector<Material> result;
    for (const Material& material : materials) {
        if (material.getActive()) {
            result.push_back(material);
        }
    }
    return result;
}

void MaterialService::update(int id, const std::string& name,
    const std::string& description, int minStock)
{
    // Validate the whole change on a copy before updating stored data.
    // Swapping the collection also prevents a partially applied update.
    std::vector<Material> updated = materials;
    for (Material& material : updated) {
        if (material.getId() == id) {
            material.setName(name);
            material.setDescription(description);
            material.setMinStock(minStock);
            materials.swap(updated);
            return;
        }
    }
    throw std::out_of_range("Material not found.");
}

void MaterialService::activate(int id)
{
    findById(id).activate();
}

void MaterialService::deactivate(int id)
{
    findById(id).deactivate();
}

Material& MaterialService::findById(int id)
{
    for (Material& material : materials) {
        if (material.getId() == id) {
            return material;
        }
    }
    throw std::out_of_range("Material not found.");
}
