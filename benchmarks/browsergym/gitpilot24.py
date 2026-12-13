"""Isolated scheduling profile matching the user's v24 20-step limit."""
import parallel_rsi as pool
pool.MAX_STEPS = 20

pool.REVIEWED["gitlab"] = {90,91,92,93,94,110,111,112,118,119,120,121,122,123,124,125,126,127,132,135}

if __name__ == "__main__":
    pool.main()
