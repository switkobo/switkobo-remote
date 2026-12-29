package dev.switkobo.home;

public final class RecoveryTest {
    public static void main(String[] args) {
        Recovery r = new Recovery();
        for (long t=0; t<90000; t+=10000) {
            assert !r.check(t,true,false);
            assert !r.check(t,false,true);
        }
        assert !r.check(90000,false,false);
        assert !r.check(100000,false,false);
        assert !r.check(110000,false,true);
        assert !r.check(120000,false,false);
        assert !r.check(130000,false,false);
        assert r.check(140000,false,false);
        for (long t=150000; t<200000; t+=10000) assert !r.check(t,false,false);
        assert r.check(200000,false,false);
        assert !r.check(210000,true,false);
        assert !r.check(220000,false,false);
        assert !r.check(230000,false,false);
        assert r.check(240000,false,false);
        System.out.println("Recovery checks passed");
    }
}