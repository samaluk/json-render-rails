class CreateDemoAccountsAndOrders < ActiveRecord::Migration[8.1]
  def change
    create_table :accounts do |table|
      table.string :name, null: false
      table.index :name, unique: true
    end

    create_table :users do |table|
      table.references :account, foreign_key: true, null: false
      table.string :handle, null: false
      table.string :name, null: false
      table.index :handle, unique: true
    end

    create_table :orders do |table|
      table.references :account, foreign_key: true, null: false
      table.string :number, null: false
      table.string :status, null: false
      table.integer :total_cents, null: false
      table.string :internal_note, null: false
      table.timestamps
      table.index :number, unique: true
      table.index [:account_id, :created_at]
    end
  end
end
