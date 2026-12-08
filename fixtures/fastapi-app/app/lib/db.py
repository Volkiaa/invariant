class _Db:
    def all_users(self):
        return []

    def ban(self, user_id):
        return user_id

    def remove(self, user_id):
        return user_id

    def export_all(self):
        return []

    def create_user(self, data):
        return data


db = _Db()
