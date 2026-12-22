#pragma once
#include "DomainModels.h"
#include <functional>
#include <map>

// Inject a trusted password library (e.g. Argon2id). No plaintext fallback.
class AuthService {
public:
    using PasswordHasher = std::function<std::string(const std::string&)>;
    using PasswordVerifier = std::function<bool(const std::string&, const std::string&)>;
    AuthService(PasswordHasher hasher, PasswordVerifier verifier);
    int registerUser(const std::string& username, const std::string& password);
    int login(const std::string& username, const std::string& password) const;
    void deactivate(int userId);
private:
    PasswordHasher hasher;
    PasswordVerifier verifier;
    std::map<int, User> users;
    int nextId = 1;
};
