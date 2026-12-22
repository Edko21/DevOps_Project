#include "Material.h"

#include <cmath>
#include <stdexcept>

Material::Material(int id, const std::string& name, const std::string& description,
    const Measurements& measurements, int materialTypeId, bool active,
    int minStock, MeasurementUnit unit)
    : id(id), name(name), description(description), measurements(measurements),
      materialTypeId(materialTypeId), active(active), minStock(minStock), unit(unit)
{
    if (id <= 0 || materialTypeId <= 0) {
        throw std::invalid_argument("Material and type IDs must be positive.");
    }
    if (!std::isfinite(measurements.widthMm) || measurements.widthMm <= 0 ||
        !std::isfinite(measurements.heightMm) || measurements.heightMm <= 0 ||
        !std::isfinite(measurements.thicknessMm) || measurements.thicknessMm <= 0) {
        throw std::invalid_argument("Material dimensions must be finite and positive.");
    }
    if (unit != MeasurementUnit::Sheet) {
        throw std::invalid_argument("Unsupported measurement unit.");
    }
    setName(name);
    setMinStock(minStock);
}

int Material::getId() const { return id; }

std::string Material::getName() const { return name; }

void Material::setName(const std::string& name)
{
    if (name.find_first_not_of(" \t\n\r\f\v") == std::string::npos) {
        throw std::invalid_argument("Material name must not be empty.");
    }
    this->name = name;
}

std::string Material::getDescription() const { return description; }

void Material::setDescription(const std::string& description)
{
    this->description = description;
}

Measurements Material::getMeasurements() const { return measurements; }
int Material::getMaterialTypeId() const { return materialTypeId; }
MeasurementUnit Material::getUnit() const { return unit; }
int Material::getMinStock() const { return minStock; }

void Material::setMinStock(int minStock)
{
    if (minStock < 0) {
        throw std::invalid_argument("Minimum stock must not be negative.");
    }
    this->minStock = minStock;
}

bool Material::getActive() const { return active; }
void Material::activate() { active = true; }
void Material::deactivate() { active = false; }
