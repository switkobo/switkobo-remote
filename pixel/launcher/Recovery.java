package dev.switkobo.home;

// Only the simultaneous loss of both Termux services warrants opening a terminal.
// A stopped web server with a live manager is a valid dashboard state.
final class Recovery {
    private int missed;
    private int attempts;
    private long retryAt;

    boolean check(long elapsed, boolean remote, boolean manager) {
        if (remote || manager) {
            missed = attempts = 0;
            retryAt = 0;
            return false;
        }
        if (++missed < 3 || elapsed < retryAt) return false;
        missed = 0;
        retryAt = elapsed + (attempts == 0 ? 60000L : attempts == 1 ? 180000L : 900000L);
        attempts++;
        return true;
    }
}