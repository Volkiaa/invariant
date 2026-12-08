import pickle


def load_entry(raw: bytes):
    return pickle.loads(raw)  # ref:x4
