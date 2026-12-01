# TLS test fixtures

`tv-test-cert.pem` and `tv-test-key.pem` are a disposable self-signed certificate
and private key for simulated-TV tests on the local machine. They are public
test data, not credentials for a real TV or a user's HTTPS helper.

Never use this certificate or key for production. The helper generates and
stores its real local HTTPS configuration separately, outside the repository.
