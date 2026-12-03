
package main
import (
  "context"; "fmt"; "os"
  "github.com/jackc/pgx/v5"
)
func main(){
  db:=os.Getenv("DATABASE_URL")
  conn,err:=pgx.Connect(context.Background(),db)
  if err!=nil { fmt.Println("ERR",err); os.Exit(1) }
  defer conn.Close(context.Background())
  for _,q := range []string{
    "SELECT to_regclass('public.rooms')::text",
    "SELECT to_regclass('public.room_bookings')::text",
    "SELECT count(*) FROM rooms",
  }{
    var v string
    err:=conn.QueryRow(context.Background(),q).Scan(&v)
    if err!=nil { fmt.Println("ERR",q,err); continue }
    fmt.Println(v)
  }
}
