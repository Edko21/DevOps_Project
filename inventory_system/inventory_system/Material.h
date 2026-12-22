#pragma once
#include <string>
#include "Utils.h"

class Material {
public:
    Material(int id, const std::string& name, const std::string& description,
        const Measurements& measurements, int materialTypeId, bool active,
        int minStock = 0, MeasurementUnit unit = MeasurementUnit::Sheet);

    int getId() const;
    std::string getName() const;
    void setName(const std::string& name);
    std::string getDescription() const;
    void setDescription(const std::string& description);
    Measurements getMeasurements() const;
    int getMaterialTypeId() const;
    MeasurementUnit getUnit() const;
    int getMinStock() const;
    void setMinStock(int minStock);
    bool getActive() const;

    void activate();
    void deactivate();

private:
    const int id;
    std::string name;
    std::string description;
    Measurements measurements;
    const int materialTypeId;
    bool active;
    int minStock;
    MeasurementUnit unit;
};
