-- CreateIndex
CREATE INDEX "idx_audit_timestamp" ON "audit_logs"("timestamp");

-- CreateIndex
CREATE INDEX "idx_security_audit_timestamp" ON "security_audit_logs"("timestamp");
