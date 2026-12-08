# This file is auto-generated from the current state of the database. Instead
# of editing this file, please use the migrations feature of Active Record to
# incrementally modify your database, and then regenerate this schema definition.
#
# This file is the source Rails uses to define your schema when running `bin/rails
# db:schema:load`. When creating a new database, `bin/rails db:schema:load` tends to
# be faster and is potentially less error prone than running all of your
# migrations from scratch. Old migrations may fail to apply correctly if those
# migrations use external dependencies or application code.
#
# It's strongly recommended that you check this file into your version control system.

ActiveRecord::Schema[8.1].define(version: 2026_12_08_000000) do
  create_table "accounts", force: :cascade do |t|
    t.string "name", null: false
    t.index ["name"], name: "index_accounts_on_name", unique: true
  end

  create_table "orders", force: :cascade do |t|
    t.integer "account_id", null: false
    t.string "number", null: false
    t.string "status", null: false
    t.integer "total_cents", null: false
    t.string "internal_note", null: false
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["account_id", "created_at"], name: "index_orders_on_account_id_and_created_at"
    t.index ["account_id"], name: "index_orders_on_account_id"
    t.index ["number"], name: "index_orders_on_number", unique: true
  end

  create_table "users", force: :cascade do |t|
    t.integer "account_id", null: false
    t.string "handle", null: false
    t.string "name", null: false
    t.index ["account_id"], name: "index_users_on_account_id"
    t.index ["handle"], name: "index_users_on_handle", unique: true
  end

  add_foreign_key "orders", "accounts"
  add_foreign_key "users", "accounts"
end
