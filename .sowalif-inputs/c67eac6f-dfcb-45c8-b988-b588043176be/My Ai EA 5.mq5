//+------------------------------------------------------------------+
//|                                                AdvancedGridEA.mq5 |
//|                        Grid EA with partial exits and refills     |
//+------------------------------------------------------------------+
#property strict
#property version   "1.09"

#include <Trade/Trade.mqh>

enum ENUM_TRADE_DIRECTION
{
   Direction_BuyOnly = 0,
   Direction_SellOnly = 1,
   Direction_BuyAndSell = 2
};

enum ENUM_DISTANCE_UNIT
{
   Distance_Points = 0,
   Distance_Pips = 1
};

enum ENUM_DAILY_TARGET_MODE
{
   DailyTarget_Percent = 0,
   DailyTarget_Money = 1
};

enum ENUM_COOLING_LOT_MODE
{
   CoolingLot_Same = 0,
   CoolingLot_FixedStep = 1,
   CoolingLot_Multiplier = 2
};

input group "Main"
input ulong                InpMagicNumber              = 26062901;
input ENUM_TRADE_DIRECTION InpTradeDirection           = Direction_BuyAndSell;
input double               InpBaseLot                  = 1.00;
input int                  InpSplits                   = 10;
input double               InpTakeProfitDistance       = 10;
input double               InpPendingExtraDistance     = 0;
input bool                 InpUseServerTPForRefills    = false;
input bool                 InpEnableAuditLog           = true;
input bool                 InpRefillRecycles           = true;
input ENUM_DISTANCE_UNIT   InpDistanceUnit             = Distance_Points;
input int                  InpMaxBuyOpenPositions      = 5;
input int                  InpMaxSellOpenPositions     = 5;
input int                  InpDeviationPoints          = 20;

input group "Cooling"
input double               InpCoolingDistance          = 100;
input ENUM_COOLING_LOT_MODE InpCoolingLotMode          = CoolingLot_Same;
input double               InpCoolingFixedStepLot      = 0.10;
input double               InpCoolingMultiplier        = 2.00;

input group "Daily Target"
input bool                 InpUseDailyTarget           = true;
input ENUM_DAILY_TARGET_MODE InpDailyTargetMode        = DailyTarget_Percent;
input double               InpDailyTargetValue         = 10.0;
input int                  InpDayStartHour             = 0;
input int                  InpResumeAfterMinutes       = 60;
input bool                 InpResetDailyStateOnInit    = false;
input bool                 InpCloseAllOnDailyTarget    = true;
input bool                 InpUseDailyTradeLimit       = false;
input int                  InpMaxDailyTrades           = 20;

input group "Chart"
input bool                 InpStartTradingEnabled      = true;
input bool                 InpShowPanel                = true;

CTrade trade;

string BUTTON_NAME = "AdvancedGridEA_Toggle";
string LABEL_PREFIX = "AdvancedGridEA_Status_";
#define PANEL_LINE_COUNT 8
string GV_PREFIX;
string GV_DAILY_LIMIT_PREFIX;

bool     g_trading_enabled = true;
bool     g_daily_stopped = false;
datetime g_day_start = 0;
double   g_day_balance = 0.0;
int      g_daily_trade_count = 0;

//+------------------------------------------------------------------+
int OnInit()
{
   trade.SetExpertMagicNumber(InpMagicNumber);
   trade.SetDeviationInPoints(InpDeviationPoints);
   GV_PREFIX = "AdvancedGridEA_" + (string)AccountInfoInteger(ACCOUNT_LOGIN) + "_" + _Symbol + "_" + (string)InpMagicNumber + "_";
   GV_DAILY_LIMIT_PREFIX = "AdvancedGridEA_" + (string)AccountInfoInteger(ACCOUNT_LOGIN) + "_ALL_SYMBOLS_" + (string)InpMagicNumber + "_";

   g_trading_enabled = InpStartTradingEnabled;
   if(InpResetDailyStateOnInit)
      DeleteDayStateGlobals();
   LoadOrCreateDayState();
   CreatePanel();
   AuditLog("INIT", "EA", "", 0, 0.0, 0.0, 0.0, "AdvancedGridEA 1.09 loaded");

   EventSetTimer(5);
   return INIT_SUCCEEDED;
}

//+------------------------------------------------------------------+
void OnDeinit(const int reason)
{
   EventKillTimer();
   ObjectDelete(0, BUTTON_NAME);
   for(int i = 0; i < PANEL_LINE_COUNT; i++)
      ObjectDelete(0, LABEL_PREFIX + (string)i);
}

//+------------------------------------------------------------------+
void OnTimer()
{
   LoadOrCreateDayState();
   RegisterManagedPositionsFromComments();
   RecoverUnregisteredPositionStates();
   ResetCoolingAnchorsWhenFlat();
   CheckDailyTarget();
   UpdatePanel();
}

//+------------------------------------------------------------------+
void OnTick()
{
   LoadOrCreateDayState();
   RegisterManagedPositionsFromComments();
   RecoverUnregisteredPositionStates();
   ResetCoolingAnchorsWhenFlat();
   CheckDailyTarget();

   ManagePartialExits();

   if(CanOpenNewTrades())
   {
      EnsureInitialPositions();
      ManageCooling();
   }

   UpdatePanel();
}

//+------------------------------------------------------------------+
void OnChartEvent(const int id,const long &lparam,const double &dparam,const string &sparam)
{
   if(id == CHARTEVENT_OBJECT_CLICK && sparam == BUTTON_NAME)
   {
      g_trading_enabled = !g_trading_enabled;
      if(!g_trading_enabled)
         DeleteAllOurOrders();
      UpdatePanel();
   }
}

//+------------------------------------------------------------------+
void OnTradeTransaction(const MqlTradeTransaction &trans,
                        const MqlTradeRequest &request,
                        const MqlTradeResult &result)
{
   if(trans.type != TRADE_TRANSACTION_DEAL_ADD)
      return;

   if(!HistoryDealSelect(trans.deal))
      return;

   if((ulong)HistoryDealGetInteger(trans.deal, DEAL_MAGIC) != InpMagicNumber)
      return;

   if(HistoryDealGetString(trans.deal, DEAL_SYMBOL) != _Symbol)
      return;

   long entry = HistoryDealGetInteger(trans.deal, DEAL_ENTRY);
   long deal_type = HistoryDealGetInteger(trans.deal, DEAL_TYPE);
   double deal_price = HistoryDealGetDouble(trans.deal, DEAL_PRICE);

   if(entry == DEAL_ENTRY_IN)
   {
      string kind;
      double initial_volume;
      int splits;
      string comment = HistoryDealGetString(trans.deal, DEAL_COMMENT);
      ulong identifier = (ulong)HistoryDealGetInteger(trans.deal, DEAL_POSITION_ID);
      double volume = HistoryDealGetDouble(trans.deal, DEAL_VOLUME);
      string direction = (deal_type == DEAL_TYPE_BUY ? "BUY" : (deal_type == DEAL_TYPE_SELL ? "SELL" : ""));

      if(ParseComment(comment, kind, initial_volume, splits) && IsManagedKind(kind))
      {
         SavePositionState(identifier, kind, initial_volume, splits);

         if(kind == "C")
         {
            if(deal_type == DEAL_TYPE_BUY)
               SaveCoolingAnchor(POSITION_TYPE_BUY, deal_price);
            else if(deal_type == DEAL_TYPE_SELL)
               SaveCoolingAnchor(POSITION_TYPE_SELL, deal_price);
         }

         AuditLog("DEAL_IN", kind, direction, identifier, volume, volume, deal_price, comment);
      }
      else
      {
         AuditLog("DEAL_IN_UNKNOWN", "", direction, identifier, volume, volume, deal_price, comment);
      }
      return;
   }

   if(entry != DEAL_ENTRY_OUT)
      return;

   long reason = HistoryDealGetInteger(trans.deal, DEAL_REASON);
   ulong identifier = (ulong)HistoryDealGetInteger(trans.deal, DEAL_POSITION_ID);
   double volume = HistoryDealGetDouble(trans.deal, DEAL_VOLUME);
   string kind = "";
   double initial_volume = 0.0;
   int splits = 0;
   LoadPositionState(identifier, kind, initial_volume, splits);
   string direction = (deal_type == DEAL_TYPE_SELL ? "BUY_CLOSE" : (deal_type == DEAL_TYPE_BUY ? "SELL_CLOSE" : ""));
   AuditLog("DEAL_OUT", kind, direction, identifier, volume, 0.0, deal_price, DealReasonText(reason));

   // Server-side TP refill support is optional. The default EA-managed refill path is
   // handled inside ManagePartialExits(), which avoids server TP closing a whole netted position.
   if(reason != DEAL_REASON_TP || !InpUseServerTPForRefills || !InpRefillRecycles)
      return;

   if(!CanOpenNewTrades())
      return;

   if(deal_type == DEAL_TYPE_SELL)
      PlaceRefillPending(ORDER_TYPE_BUY_LIMIT, volume, deal_price);
   else if(deal_type == DEAL_TYPE_BUY)
      PlaceRefillPending(ORDER_TYPE_SELL_LIMIT, volume, deal_price);
}

//+------------------------------------------------------------------+
double UnitPoint()
{
   if(InpDistanceUnit == Distance_Points)
      return _Point;

   if(_Digits == 3 || _Digits == 5)
      return _Point * 10.0;

   return _Point;
}

//+------------------------------------------------------------------+
double DistanceToPrice(double distance)
{
   return distance * UnitPoint();
}

//+------------------------------------------------------------------+
double TpDistancePrice()
{
   return DistanceToPrice(InpTakeProfitDistance);
}

//+------------------------------------------------------------------+
double PendingDistancePrice()
{
   return DistanceToPrice(InpTakeProfitDistance + InpPendingExtraDistance);
}

//+------------------------------------------------------------------+
double NormalizePrice(double price)
{
   return NormalizeDouble(price, _Digits);
}

//+------------------------------------------------------------------+
int VolumeDigits()
{
   double step = SymbolInfoDouble(_Symbol, SYMBOL_VOLUME_STEP);
   int digits = 0;
   while(digits < 8 && MathAbs(step - NormalizeDouble(step, digits)) > 0.00000001)
      digits++;
   return digits;
}

//+------------------------------------------------------------------+
double NormalizeVolumeDown(double volume)
{
   double min_lot = SymbolInfoDouble(_Symbol, SYMBOL_VOLUME_MIN);
   double max_lot = SymbolInfoDouble(_Symbol, SYMBOL_VOLUME_MAX);
   double step = SymbolInfoDouble(_Symbol, SYMBOL_VOLUME_STEP);

   if(volume < min_lot)
      return 0.0;

   volume = MathMin(volume, max_lot);
   volume = MathFloor(volume / step + 0.00000001) * step;
   return NormalizeDouble(volume, VolumeDigits());
}

//+------------------------------------------------------------------+
double NormalizeVolumeNearest(double volume)
{
   double min_lot = SymbolInfoDouble(_Symbol, SYMBOL_VOLUME_MIN);
   double max_lot = SymbolInfoDouble(_Symbol, SYMBOL_VOLUME_MAX);
   double step = SymbolInfoDouble(_Symbol, SYMBOL_VOLUME_STEP);

   volume = MathMax(min_lot, MathMin(volume, max_lot));
   volume = MathRound(volume / step) * step;
   return NormalizeDouble(volume, VolumeDigits());
}

//+------------------------------------------------------------------+
bool IsOurPosition()
{
   return PositionGetString(POSITION_SYMBOL) == _Symbol &&
          (ulong)PositionGetInteger(POSITION_MAGIC) == InpMagicNumber;
}

//+------------------------------------------------------------------+
bool IsManagedKind(string kind)
{
   return kind == "B" || kind == "C" || kind == "R";
}

//+------------------------------------------------------------------+
bool IsBaseOrCoolingKind(string kind)
{
   return kind == "B" || kind == "C";
}

//+------------------------------------------------------------------+
int KindToCode(string kind)
{
   if(kind == "B")
      return 1;
   if(kind == "C")
      return 2;
   if(kind == "R")
      return 3;
   return 0;
}

//+------------------------------------------------------------------+
string CodeToKind(int code)
{
   if(code == 1)
      return "B";
   if(code == 2)
      return "C";
   if(code == 3)
      return "R";
   return "";
}

//+------------------------------------------------------------------+
bool IsBaseOrCoolingComment(string comment)
{
   string kind;
   double initial_volume;
   int splits;
   if(!ParseComment(comment, kind, initial_volume, splits))
      return false;

   return IsBaseOrCoolingKind(kind);
}

//+------------------------------------------------------------------+
bool IsManagedComment(string comment)
{
   string kind;
   double initial_volume;
   int splits;
   if(!ParseComment(comment, kind, initial_volume, splits))
      return false;

   return IsManagedKind(kind);
}

//+------------------------------------------------------------------+
string MakeComment(string kind, double initial_volume, int splits)
{
   return "GE|" + kind + "|" + DoubleToString(initial_volume, VolumeDigits()) + "|" + (string)splits;
}

//+------------------------------------------------------------------+
bool ParseComment(string comment, string &kind, double &initial_volume, int &splits)
{
   string parts[];
   ushort sep = StringGetCharacter("|", 0);
   int count = StringSplit(comment, sep, parts);

   if(count < 4 || parts[0] != "GE")
      return false;

   kind = parts[1];
   initial_volume = StringToDouble(parts[2]);
   splits = (int)StringToInteger(parts[3]);

   return (splits > 0 && initial_volume > 0.0);
}

//+------------------------------------------------------------------+
datetime CurrentServerTime()
{
   datetime t = TimeTradeServer();
   if(t <= 0)
      t = TimeCurrent();
   return t;
}

//+------------------------------------------------------------------+
datetime CalculateDayStart(datetime now)
{
   MqlDateTime dt;
   TimeToStruct(now, dt);
   dt.hour = InpDayStartHour;
   dt.min = 0;
   dt.sec = 0;

   datetime start = StructToTime(dt);
   if(now < start)
      start -= 86400;

   return start;
}

//+------------------------------------------------------------------+
void SaveDayState()
{
   GlobalVariableSet(GV_PREFIX + "day_start", (double)g_day_start);
   GlobalVariableSet(GV_PREFIX + "day_balance", g_day_balance);
   GlobalVariableSet(GV_PREFIX + "daily_stopped", g_daily_stopped ? 1.0 : 0.0);
   SaveGlobalDailyTradeCount();
}

//+------------------------------------------------------------------+
void DeleteDayStateGlobals()
{
   GlobalVariableDel(GV_PREFIX + "day_start");
   GlobalVariableDel(GV_PREFIX + "day_balance");
   GlobalVariableDel(GV_PREFIX + "daily_stopped");
   GlobalVariableDel(GV_DAILY_LIMIT_PREFIX + "daily_trade_day_start");
   GlobalVariableDel(GV_DAILY_LIMIT_PREFIX + "daily_trade_count");
}

//+------------------------------------------------------------------+
void SaveGlobalDailyTradeCount()
{
   GlobalVariableSet(GV_DAILY_LIMIT_PREFIX + "daily_trade_day_start", (double)g_day_start);
   GlobalVariableSet(GV_DAILY_LIMIT_PREFIX + "daily_trade_count", (double)g_daily_trade_count);
}

//+------------------------------------------------------------------+
void LoadOrResetGlobalDailyTradeCount(datetime current_start)
{
   bool has_day = GlobalVariableCheck(GV_DAILY_LIMIT_PREFIX + "daily_trade_day_start");
   datetime saved_day = has_day
                        ? (datetime)(long)GlobalVariableGet(GV_DAILY_LIMIT_PREFIX + "daily_trade_day_start")
                        : 0;

   if(has_day && saved_day == current_start)
   {
      g_daily_trade_count = GlobalVariableCheck(GV_DAILY_LIMIT_PREFIX + "daily_trade_count")
                            ? (int)GlobalVariableGet(GV_DAILY_LIMIT_PREFIX + "daily_trade_count")
                            : 0;
      return;
   }

   g_daily_trade_count = 0;
   SaveGlobalDailyTradeCount();
}

//+------------------------------------------------------------------+
string SafeFileNamePart(string value)
{
   StringReplace(value, "\\", "_");
   StringReplace(value, "/", "_");
   StringReplace(value, ":", "_");
   StringReplace(value, "*", "_");
   StringReplace(value, "?", "_");
   StringReplace(value, "\"", "_");
   StringReplace(value, "<", "_");
   StringReplace(value, ">", "_");
   StringReplace(value, "|", "_");
   return value;
}

//+------------------------------------------------------------------+
string AuditFileName()
{
   return "AdvancedGridEA_Audit_" +
          (string)AccountInfoInteger(ACCOUNT_LOGIN) + "_" +
          SafeFileNamePart(_Symbol) + "_" +
          (string)InpMagicNumber + ".csv";
}

//+------------------------------------------------------------------+
string DealReasonText(long reason)
{
   if(reason == DEAL_REASON_CLIENT)   return "CLIENT";
   if(reason == DEAL_REASON_MOBILE)   return "MOBILE";
   if(reason == DEAL_REASON_WEB)      return "WEB";
   if(reason == DEAL_REASON_EXPERT)   return "EXPERT";
   if(reason == DEAL_REASON_SL)       return "SL";
   if(reason == DEAL_REASON_TP)       return "TP";
   if(reason == DEAL_REASON_SO)       return "STOP_OUT";
   if(reason == DEAL_REASON_ROLLOVER) return "ROLLOVER";
   return "REASON_" + (string)reason;
}

//+------------------------------------------------------------------+
void AuditLog(string action, string kind, string direction, ulong identifier,
              double volume, double remaining, double price, string reason)
{
   if(!InpEnableAuditLog)
      return;

   string file_name = AuditFileName();
   int handle = FileOpen(file_name, FILE_READ | FILE_WRITE | FILE_CSV | FILE_ANSI, ';');
   if(handle == INVALID_HANDLE)
      return;

   if(FileSize(handle) == 0)
   {
      FileWrite(handle,
                "Time", "Action", "Kind", "Direction", "PositionID", "Volume",
                "Remaining", "Price", "Reason", "Symbol", "Magic", "Equity", "Balance");
   }

   FileSeek(handle, 0, SEEK_END);
   FileWrite(handle,
             TimeToString(CurrentServerTime(), TIME_DATE | TIME_SECONDS),
             action,
             kind,
             direction,
             (string)identifier,
             DoubleToString(volume, VolumeDigits()),
             DoubleToString(remaining, VolumeDigits()),
             DoubleToString(price, _Digits),
             reason,
             _Symbol,
             (string)InpMagicNumber,
             DoubleToString(AccountInfoDouble(ACCOUNT_EQUITY), 2),
             DoubleToString(AccountInfoDouble(ACCOUNT_BALANCE), 2));

   FileClose(handle);
}


//+------------------------------------------------------------------+
string PositionStateKey(ulong identifier, string field)
{
   return GV_PREFIX + "pos_" + (string)identifier + "_" + field;
}

//+------------------------------------------------------------------+
void SavePositionState(ulong identifier, string kind, double initial_volume, int splits)
{
   if(identifier == 0 || !IsManagedKind(kind) || initial_volume <= 0.0 || splits <= 0)
      return;

   GlobalVariableSet(PositionStateKey(identifier, "kind"), (double)KindToCode(kind));
   GlobalVariableSet(PositionStateKey(identifier, "initial_volume"), initial_volume);
   GlobalVariableSet(PositionStateKey(identifier, "splits"), (double)splits);
}

//+------------------------------------------------------------------+
bool LoadPositionState(ulong identifier, string &kind, double &initial_volume, int &splits)
{
   if(identifier == 0)
      return false;

   string kind_key = PositionStateKey(identifier, "kind");
   string volume_key = PositionStateKey(identifier, "initial_volume");
   string splits_key = PositionStateKey(identifier, "splits");

   if(!GlobalVariableCheck(kind_key) || !GlobalVariableCheck(volume_key) || !GlobalVariableCheck(splits_key))
      return false;

   kind = CodeToKind((int)GlobalVariableGet(kind_key));
   initial_volume = GlobalVariableGet(volume_key);
   splits = (int)GlobalVariableGet(splits_key);

   return IsManagedKind(kind) && initial_volume > 0.0 && splits > 0;
}

//+------------------------------------------------------------------+
int LoadClosedSteps(ulong identifier)
{
   if(identifier == 0)
      return 0;

   string key = PositionStateKey(identifier, "closed_steps");
   if(!GlobalVariableCheck(key))
      return 0;

   int value = (int)GlobalVariableGet(key);
   if(value < 0)
      value = 0;
   return value;
}

//+------------------------------------------------------------------+
void SaveClosedSteps(ulong identifier, int closed_steps)
{
   if(identifier == 0)
      return;

   if(closed_steps < 0)
      closed_steps = 0;

   int old_steps = LoadClosedSteps(identifier);
   if(closed_steps < old_steps)
      closed_steps = old_steps;

   GlobalVariableSet(PositionStateKey(identifier, "closed_steps"), (double)closed_steps);
}


//+------------------------------------------------------------------+
string DirectionKey(ENUM_POSITION_TYPE type)
{
   if(type == POSITION_TYPE_BUY)
      return "buy";
   return "sell";
}

//+------------------------------------------------------------------+
string CoolingAnchorKey(ENUM_POSITION_TYPE type)
{
   return GV_PREFIX + "cooling_" + DirectionKey(type) + "_anchor";
}

//+------------------------------------------------------------------+
void SaveCoolingAnchor(ENUM_POSITION_TYPE type, double price)
{
   if(price <= 0.0)
      return;

   price = NormalizePrice(price);
   string key = CoolingAnchorKey(type);

   if(GlobalVariableCheck(key))
   {
      double old_price = GlobalVariableGet(key);
      if(type == POSITION_TYPE_BUY)
         price = MathMin(old_price, price);
      else
         price = MathMax(old_price, price);
   }

   GlobalVariableSet(key, price);
}

//+------------------------------------------------------------------+
bool LoadCoolingAnchor(ENUM_POSITION_TYPE type, double &price)
{
   string key = CoolingAnchorKey(type);
   if(!GlobalVariableCheck(key))
      return false;

   price = GlobalVariableGet(key);
   return price > 0.0;
}

//+------------------------------------------------------------------+
void DeleteCoolingAnchor(ENUM_POSITION_TYPE type)
{
   GlobalVariableDel(CoolingAnchorKey(type));
}

//+------------------------------------------------------------------+
int CountOurPositionsInDirection(ENUM_POSITION_TYPE type)
{
   int count = 0;
   for(int i = PositionsTotal() - 1; i >= 0; i--)
   {
      ulong ticket = PositionGetTicket(i);
      if(ticket == 0 || !PositionSelectByTicket(ticket))
         continue;

      if(!IsOurPosition())
         continue;

      if((ENUM_POSITION_TYPE)PositionGetInteger(POSITION_TYPE) == type)
         count++;
   }
   return count;
}

//+------------------------------------------------------------------+
bool HasAnyOurPosition()
{
   for(int i = PositionsTotal() - 1; i >= 0; i--)
   {
      ulong ticket = PositionGetTicket(i);
      if(ticket == 0 || !PositionSelectByTicket(ticket))
         continue;

      if(IsOurPosition())
         return true;
   }
   return false;
}

//+------------------------------------------------------------------+
bool HasAnyOurPending()
{
   for(int i = OrdersTotal() - 1; i >= 0; i--)
   {
      ulong ticket = OrderGetTicket(i);
      if(ticket == 0 || !OrderSelect(ticket))
         continue;

      if(OrderGetString(ORDER_SYMBOL) == _Symbol &&
         (ulong)OrderGetInteger(ORDER_MAGIC) == InpMagicNumber)
      {
         return true;
      }
   }
   return false;
}

//+------------------------------------------------------------------+
bool HasAnyOurExposure()
{
   return HasAnyOurPosition() || HasAnyOurPending();
}

//+------------------------------------------------------------------+
bool HasOurExposureInDirectionStrict(ENUM_POSITION_TYPE type)
{
   return HasOurPositionInDirection(type) || HasOurPendingInDirection(type);
}

//+------------------------------------------------------------------+
bool GetDirectionalExtremes(ENUM_POSITION_TYPE type, double &lowest, double &highest)
{
   bool found = false;
   lowest = 0.0;
   highest = 0.0;

   for(int i = PositionsTotal() - 1; i >= 0; i--)
   {
      ulong ticket = PositionGetTicket(i);
      if(ticket == 0 || !PositionSelectByTicket(ticket))
         continue;

      if(!IsOurPosition())
         continue;

      if((ENUM_POSITION_TYPE)PositionGetInteger(POSITION_TYPE) != type)
         continue;

      double price = PositionGetDouble(POSITION_PRICE_OPEN);
      if(!found)
      {
         lowest = price;
         highest = price;
         found = true;
      }
      else
      {
         lowest = MathMin(lowest, price);
         highest = MathMax(highest, price);
      }
   }

   return found;
}

//+------------------------------------------------------------------+
double GuessInitialVolumeForKind(string kind, double current_volume, ENUM_POSITION_TYPE type, double open_price)
{
   double step = SymbolInfoDouble(_Symbol, SYMBOL_VOLUME_STEP);
   double guessed = current_volume;

   if(kind == "B" || InpCoolingLotMode == CoolingLot_Same)
      guessed = InpBaseLot;
   else if(kind == "C")
   {
      double best = InpBaseLot;
      double best_diff = 100000000.0;
      int max_count = InpMaxBuyOpenPositions;
      if(InpMaxSellOpenPositions > max_count)
         max_count = InpMaxSellOpenPositions;
      if(max_count < 10)
         max_count = 10;

      for(int n = 1; n <= max_count; n++)
      {
         double candidate = CoolingLot(n);
         if(candidate + step * 0.5 < current_volume)
            continue;

         double diff = MathAbs(candidate - current_volume);
         if(diff < best_diff)
         {
            best_diff = diff;
            best = candidate;
         }
      }
      guessed = best;
   }

   if(guessed + step * 0.5 < current_volume)
      guessed = current_volume;

   return NormalizeVolumeNearest(guessed);
}

//+------------------------------------------------------------------+
bool RecoverPositionStateFromExposure(string &kind, double &initial_volume, int &splits)
{
   if(!IsOurPosition())
      return false;

   ENUM_POSITION_TYPE type = (ENUM_POSITION_TYPE)PositionGetInteger(POSITION_TYPE);
   double open_price = PositionGetDouble(POSITION_PRICE_OPEN);
   double current_volume = PositionGetDouble(POSITION_VOLUME);
   int direction_count = CountOurPositionsInDirection(type);
   double lowest = 0.0;
   double highest = 0.0;
   bool has_extremes = GetDirectionalExtremes(type, lowest, highest);
   double tolerance = _Point * 2.0;
   double stored_anchor = 0.0;
   bool has_anchor = LoadCoolingAnchor(type, stored_anchor);

   kind = "B";
   if(kind == "B" && has_anchor && MathAbs(open_price - stored_anchor) <= MathMax(tolerance, DistanceToPrice(InpCoolingDistance) * 0.25))
      kind = "C";

   if(kind == "B" && direction_count > 1 && has_extremes)
   {
      if(type == POSITION_TYPE_BUY && open_price < highest - tolerance)
         kind = "C";
      else if(type == POSITION_TYPE_SELL && open_price > lowest + tolerance)
         kind = "C";
   }

   initial_volume = GuessInitialVolumeForKind(kind, current_volume, type, open_price);
   splits = InpSplits;

   if(initial_volume <= 0.0 || splits <= 0)
      return false;

   ulong identifier = (ulong)PositionGetInteger(POSITION_IDENTIFIER);
   SavePositionState(identifier, kind, initial_volume, splits);

   if(kind == "C")
      SaveCoolingAnchor(type, open_price);

   return true;
}

//+------------------------------------------------------------------+
void RecoverUnregisteredPositionStates()
{
   for(int i = PositionsTotal() - 1; i >= 0; i--)
   {
      ulong ticket = PositionGetTicket(i);
      if(ticket == 0 || !PositionSelectByTicket(ticket))
         continue;

      if(!IsOurPosition())
         continue;

      string kind;
      double initial_volume;
      int splits;
      if(LoadPositionState((ulong)PositionGetInteger(POSITION_IDENTIFIER), kind, initial_volume, splits))
         continue;

      if(ParseComment(PositionGetString(POSITION_COMMENT), kind, initial_volume, splits) && IsManagedKind(kind))
      {
         SavePositionState((ulong)PositionGetInteger(POSITION_IDENTIFIER), kind, initial_volume, splits);
         if(kind == "C")
            SaveCoolingAnchor((ENUM_POSITION_TYPE)PositionGetInteger(POSITION_TYPE), PositionGetDouble(POSITION_PRICE_OPEN));
         continue;
      }

      RecoverPositionStateFromExposure(kind, initial_volume, splits);
   }
}

//+------------------------------------------------------------------+
void ResetCoolingAnchorsWhenFlat()
{
   if(!HasOurExposureInDirectionStrict(POSITION_TYPE_BUY))
      DeleteCoolingAnchor(POSITION_TYPE_BUY);

   if(!HasOurExposureInDirectionStrict(POSITION_TYPE_SELL))
      DeleteCoolingAnchor(POSITION_TYPE_SELL);
}

//+------------------------------------------------------------------+
bool GetManagedPositionState(string &kind, double &initial_volume, int &splits)
{
   ulong identifier = (ulong)PositionGetInteger(POSITION_IDENTIFIER);

   if(LoadPositionState(identifier, kind, initial_volume, splits))
      return true;

   string comment = PositionGetString(POSITION_COMMENT);
   if(ParseComment(comment, kind, initial_volume, splits) && IsManagedKind(kind))
   {
      SavePositionState(identifier, kind, initial_volume, splits);
      if(kind == "C")
         SaveCoolingAnchor((ENUM_POSITION_TYPE)PositionGetInteger(POSITION_TYPE), PositionGetDouble(POSITION_PRICE_OPEN));
      return true;
   }

   return RecoverPositionStateFromExposure(kind, initial_volume, splits);
}

//+------------------------------------------------------------------+
void RegisterManagedPositionsFromComments()
{
   for(int i = PositionsTotal() - 1; i >= 0; i--)
   {
      ulong ticket = PositionGetTicket(i);
      if(ticket == 0 || !PositionSelectByTicket(ticket))
         continue;

      if(!IsOurPosition())
         continue;

      string kind;
      double initial_volume;
      int splits;
      if(ParseComment(PositionGetString(POSITION_COMMENT), kind, initial_volume, splits) && IsManagedKind(kind))
      {
         SavePositionState((ulong)PositionGetInteger(POSITION_IDENTIFIER), kind, initial_volume, splits);
         if(kind == "C")
            SaveCoolingAnchor((ENUM_POSITION_TYPE)PositionGetInteger(POSITION_TYPE), PositionGetDouble(POSITION_PRICE_OPEN));
      }
   }
}

//+------------------------------------------------------------------+
void LoadOrCreateDayState()
{
   datetime current_start = CalculateDayStart(CurrentServerTime());
   bool has_state = GlobalVariableCheck(GV_PREFIX + "day_start");

   if(has_state)
   {
      datetime saved_start = (datetime)(long)GlobalVariableGet(GV_PREFIX + "day_start");
      if(saved_start == current_start)
      {
         g_day_start = saved_start;
         g_day_balance = GlobalVariableGet(GV_PREFIX + "day_balance");
         g_daily_stopped = GlobalVariableGet(GV_PREFIX + "daily_stopped") > 0.5;
         LoadOrResetGlobalDailyTradeCount(current_start);
         return;
      }
   }

   g_day_start = current_start;
   g_day_balance = AccountInfoDouble(ACCOUNT_BALANCE);
   g_daily_stopped = false;
   LoadOrResetGlobalDailyTradeCount(current_start);
   SaveDayState();
}

//+------------------------------------------------------------------+
bool IsAfterResumeTime()
{
   return CurrentServerTime() >= g_day_start + InpResumeAfterMinutes * 60;
}

//+------------------------------------------------------------------+
bool HasDailyTradeSlot()
{
   LoadOrResetGlobalDailyTradeCount(g_day_start);
   return !InpUseDailyTradeLimit || InpMaxDailyTrades <= 0 || g_daily_trade_count < InpMaxDailyTrades;
}

//+------------------------------------------------------------------+
void RegisterDailyTrade(string action, string kind, string direction, double volume, double price)
{
   if(!InpUseDailyTradeLimit || InpMaxDailyTrades <= 0)
      return;

   LoadOrResetGlobalDailyTradeCount(g_day_start);
   g_daily_trade_count++;
   SaveDayState();
   AuditLog(action, kind, direction, 0, volume, 0.0, price,
            "daily_count=" + (string)g_daily_trade_count + "/" + (string)InpMaxDailyTrades);
}

//+------------------------------------------------------------------+
bool CanOpenNewTrades()
{
   return g_trading_enabled && !g_daily_stopped && IsAfterResumeTime() && HasDailyTradeSlot();
}

//+------------------------------------------------------------------+
double DailyTargetEquity()
{
   if(InpDailyTargetMode == DailyTarget_Percent)
      return g_day_balance * (1.0 + InpDailyTargetValue / 100.0);

   return g_day_balance + InpDailyTargetValue;
}

//+------------------------------------------------------------------+
void CheckDailyTarget()
{
   if(!InpUseDailyTarget)
      return;

   // If the EA had already marked the daily target as reached while CloseAll was off,
   // or the user enabled CloseAll afterwards, keep retrying the protective close
   // until all EA exposure for this symbol/magic is gone.
   if(g_daily_stopped)
   {
      if(InpCloseAllOnDailyTarget && HasAnyOurExposure())
      {
         AuditLog("DAILY_TARGET_CLOSE_RETRY", "EA", "", 0, 0.0, 0.0, AccountInfoDouble(ACCOUNT_EQUITY),
                  "daily_stopped_with_active_exposure");
         CloseAllOurPositions("DAILY_TARGET_RETRY");
         DeleteAllOurOrders("DAILY_TARGET_RETRY");
      }
      return;
   }

   if(AccountInfoDouble(ACCOUNT_EQUITY) < DailyTargetEquity())
      return;

   AuditLog("DAILY_TARGET_HIT", "EA", "", 0, 0.0, 0.0, AccountInfoDouble(ACCOUNT_EQUITY),
            InpCloseAllOnDailyTarget ? "close_all_enabled" : "stop_only_no_full_close");

   if(InpCloseAllOnDailyTarget)
      CloseAllOurPositions("DAILY_TARGET");

   // Always delete pending refill orders after the daily target is reached so no new
   // exposure is opened after the daily stop.
   DeleteAllOurOrders("DAILY_TARGET");
   g_daily_stopped = true;
   SaveDayState();
}

//+------------------------------------------------------------------+
void CloseAllOurPositions(string reason)
{
   for(int i = PositionsTotal() - 1; i >= 0; i--)
   {
      ulong ticket = PositionGetTicket(i);
      if(ticket == 0 || !PositionSelectByTicket(ticket))
         continue;

      if(IsOurPosition())
      {
         string kind;
         double initial_volume;
         int splits;
         GetManagedPositionState(kind, initial_volume, splits);
         double volume = PositionGetDouble(POSITION_VOLUME);
         double price = PositionGetDouble(POSITION_PRICE_OPEN);
         AuditLog("REQUEST_CLOSE_ALL", kind, "", (ulong)PositionGetInteger(POSITION_IDENTIFIER), volume, volume, price, reason);
         trade.PositionClose(ticket, InpDeviationPoints);
      }
   }
}

//+------------------------------------------------------------------+
void DeleteAllOurOrders(string reason = "")
{
   for(int i = OrdersTotal() - 1; i >= 0; i--)
   {
      ulong ticket = OrderGetTicket(i);
      if(ticket == 0 || !OrderSelect(ticket))
         continue;

      if(OrderGetString(ORDER_SYMBOL) == _Symbol &&
         (ulong)OrderGetInteger(ORDER_MAGIC) == InpMagicNumber)
      {
         AuditLog("REQUEST_DELETE_ORDER", "R", "", ticket, OrderGetDouble(ORDER_VOLUME_INITIAL), 0.0,
                  OrderGetDouble(ORDER_PRICE_OPEN), reason);
         trade.OrderDelete(ticket);
      }
   }
}

//+------------------------------------------------------------------+
int CountBaseCoolingPositions(ENUM_POSITION_TYPE type)
{
   int count = 0;
   for(int i = PositionsTotal() - 1; i >= 0; i--)
   {
      ulong ticket = PositionGetTicket(i);
      if(ticket == 0 || !PositionSelectByTicket(ticket))
         continue;

      if(!IsOurPosition())
         continue;

      if((ENUM_POSITION_TYPE)PositionGetInteger(POSITION_TYPE) != type)
         continue;

      string kind;
      double initial_volume;
      int splits;
      if(GetManagedPositionState(kind, initial_volume, splits) && IsBaseOrCoolingKind(kind))
         count++;
   }
   return count;
}

//+------------------------------------------------------------------+
int CountCoolingPositions(ENUM_POSITION_TYPE type)
{
   int count = 0;
   for(int i = PositionsTotal() - 1; i >= 0; i--)
   {
      ulong ticket = PositionGetTicket(i);
      if(ticket == 0 || !PositionSelectByTicket(ticket))
         continue;

      if(!IsOurPosition())
         continue;

      if((ENUM_POSITION_TYPE)PositionGetInteger(POSITION_TYPE) != type)
         continue;

      string kind;
      double initial_volume;
      int splits;
      if(GetManagedPositionState(kind, initial_volume, splits) && kind == "C")
         count++;
   }
   return count;
}

//+------------------------------------------------------------------+
bool HasDirection(ENUM_POSITION_TYPE type)
{
   if(type == POSITION_TYPE_BUY)
      return InpTradeDirection == Direction_BuyOnly || InpTradeDirection == Direction_BuyAndSell;

   return InpTradeDirection == Direction_SellOnly || InpTradeDirection == Direction_BuyAndSell;
}

//+------------------------------------------------------------------+
bool IsPendingForDirection(ENUM_ORDER_TYPE order_type, ENUM_POSITION_TYPE type)
{
   if(type == POSITION_TYPE_BUY)
      return order_type == ORDER_TYPE_BUY_LIMIT || order_type == ORDER_TYPE_BUY_STOP || order_type == ORDER_TYPE_BUY_STOP_LIMIT;

   return order_type == ORDER_TYPE_SELL_LIMIT || order_type == ORDER_TYPE_SELL_STOP || order_type == ORDER_TYPE_SELL_STOP_LIMIT;
}

//+------------------------------------------------------------------+
bool HasOurPositionInDirection(ENUM_POSITION_TYPE type)
{
   for(int i = PositionsTotal() - 1; i >= 0; i--)
   {
      ulong ticket = PositionGetTicket(i);
      if(ticket == 0 || !PositionSelectByTicket(ticket))
         continue;

      if(!IsOurPosition())
         continue;

      if((ENUM_POSITION_TYPE)PositionGetInteger(POSITION_TYPE) == type)
         return true;
   }

   return false;
}

//+------------------------------------------------------------------+
bool HasOurPendingInDirection(ENUM_POSITION_TYPE type)
{
   for(int i = OrdersTotal() - 1; i >= 0; i--)
   {
      ulong ticket = OrderGetTicket(i);
      if(ticket == 0 || !OrderSelect(ticket))
         continue;

      if(OrderGetString(ORDER_SYMBOL) != _Symbol ||
         (ulong)OrderGetInteger(ORDER_MAGIC) != InpMagicNumber)
      {
         continue;
      }

      if(IsPendingForDirection((ENUM_ORDER_TYPE)OrderGetInteger(ORDER_TYPE), type))
         return true;
   }

   return false;
}

//+------------------------------------------------------------------+
bool HasOurExposureInDirection(ENUM_POSITION_TYPE type)
{
   return HasOurPositionInDirection(type) || HasOurPendingInDirection(type);
}

//+------------------------------------------------------------------+
void EnsureInitialPositions()
{
   // Safety rule: never start a new full/base cycle while any position or pending order
   // from this EA is still alive on this symbol and magic number.
   if(HasAnyOurExposure())
      return;

   if(HasDirection(POSITION_TYPE_BUY))
   {
      OpenManagedMarket(POSITION_TYPE_BUY, NormalizeVolumeNearest(InpBaseLot), "B");
      return;
   }

   if(HasDirection(POSITION_TYPE_SELL))
   {
      OpenManagedMarket(POSITION_TYPE_SELL, NormalizeVolumeNearest(InpBaseLot), "B");
      return;
   }
}

//+------------------------------------------------------------------+
bool OpenManagedMarket(ENUM_POSITION_TYPE type, double volume, string kind)
{
   if(!HasDailyTradeSlot())
      return false;

   volume = NormalizeVolumeNearest(volume);
   if(volume <= 0.0)
      return false;

   string comment = MakeComment(kind, volume, InpSplits);

   bool ok = false;
   if(type == POSITION_TYPE_BUY)
      ok = trade.Buy(volume, _Symbol, 0.0, 0.0, 0.0, comment);
   else
      ok = trade.Sell(volume, _Symbol, 0.0, 0.0, 0.0, comment);

   AuditLog(ok ? "OPEN_MARKET_OK" : "OPEN_MARKET_FAILED", kind, (type == POSITION_TYPE_BUY ? "BUY" : "SELL"),
            0, volume, volume, 0.0, ok ? comment : "retcode=" + (string)trade.ResultRetcode());

   if(ok)
      RegisterDailyTrade("DAILY_TRADE_COUNT_MARKET", kind, (type == POSITION_TYPE_BUY ? "BUY" : "SELL"),
                         volume, 0.0);

   return ok;
}

//+------------------------------------------------------------------+
double CoolingLot(int cooling_number)
{
   if(InpCoolingLotMode == CoolingLot_FixedStep)
      return InpBaseLot + cooling_number * InpCoolingFixedStepLot;

   if(InpCoolingLotMode == CoolingLot_Multiplier)
      return InpBaseLot * MathPow(InpCoolingMultiplier, cooling_number);

   return InpBaseLot;
}

//+------------------------------------------------------------------+
bool GetBuyLowestEntry(double &price)
{
   bool found = false;
   price = 0.0;

   for(int i = PositionsTotal() - 1; i >= 0; i--)
   {
      ulong ticket = PositionGetTicket(i);
      if(ticket == 0 || !PositionSelectByTicket(ticket))
         continue;

      if(!IsOurPosition() || (ENUM_POSITION_TYPE)PositionGetInteger(POSITION_TYPE) != POSITION_TYPE_BUY)
         continue;

      string kind;
      double initial_volume;
      int splits;
      bool managed = GetManagedPositionState(kind, initial_volume, splits);

      // Refill positions are not cooling anchors, but any unknown/base/cooling position is protective.
      if(managed && kind == "R")
         continue;

      double open_price = PositionGetDouble(POSITION_PRICE_OPEN);
      if(!found || open_price < price)
      {
         found = true;
         price = open_price;
      }
   }

   double stored_anchor = 0.0;
   if(LoadCoolingAnchor(POSITION_TYPE_BUY, stored_anchor))
   {
      if(!found || stored_anchor < price)
      {
         price = stored_anchor;
         found = true;
      }
   }

   return found;
}

//+------------------------------------------------------------------+
bool GetSellHighestEntry(double &price)
{
   bool found = false;
   price = 0.0;

   for(int i = PositionsTotal() - 1; i >= 0; i--)
   {
      ulong ticket = PositionGetTicket(i);
      if(ticket == 0 || !PositionSelectByTicket(ticket))
         continue;

      if(!IsOurPosition() || (ENUM_POSITION_TYPE)PositionGetInteger(POSITION_TYPE) != POSITION_TYPE_SELL)
         continue;

      string kind;
      double initial_volume;
      int splits;
      bool managed = GetManagedPositionState(kind, initial_volume, splits);

      // Refill positions are not cooling anchors, but any unknown/base/cooling position is protective.
      if(managed && kind == "R")
         continue;

      double open_price = PositionGetDouble(POSITION_PRICE_OPEN);
      if(!found || open_price > price)
      {
         found = true;
         price = open_price;
      }
   }

   double stored_anchor = 0.0;
   if(LoadCoolingAnchor(POSITION_TYPE_SELL, stored_anchor))
   {
      if(!found || stored_anchor > price)
      {
         price = stored_anchor;
         found = true;
      }
   }

   return found;
}

//+------------------------------------------------------------------+
void ManageCooling()
{
   double cooling_distance = DistanceToPrice(InpCoolingDistance);
   if(cooling_distance <= 0.0)
      return;

   if(HasDirection(POSITION_TYPE_BUY) && CountBaseCoolingPositions(POSITION_TYPE_BUY) < InpMaxBuyOpenPositions)
   {
      double lowest = 0.0;
      double bid = SymbolInfoDouble(_Symbol, SYMBOL_BID);
      if(GetBuyLowestEntry(lowest) && bid <= NormalizePrice(lowest - cooling_distance))
      {
         int next_cooling = CountCoolingPositions(POSITION_TYPE_BUY) + 1;
         double open_price = SymbolInfoDouble(_Symbol, SYMBOL_ASK);
         if(OpenManagedMarket(POSITION_TYPE_BUY, CoolingLot(next_cooling), "C"))
         {
            SaveCoolingAnchor(POSITION_TYPE_BUY, open_price);
            RegisterManagedPositionsFromComments();
         }
      }
   }

   if(HasDirection(POSITION_TYPE_SELL) && CountBaseCoolingPositions(POSITION_TYPE_SELL) < InpMaxSellOpenPositions)
   {
      double highest = 0.0;
      double ask = SymbolInfoDouble(_Symbol, SYMBOL_ASK);
      if(GetSellHighestEntry(highest) && ask >= NormalizePrice(highest + cooling_distance))
      {
         int next_cooling = CountCoolingPositions(POSITION_TYPE_SELL) + 1;
         double open_price = SymbolInfoDouble(_Symbol, SYMBOL_BID);
         if(OpenManagedMarket(POSITION_TYPE_SELL, CoolingLot(next_cooling), "C"))
         {
            SaveCoolingAnchor(POSITION_TYPE_SELL, open_price);
            RegisterManagedPositionsFromComments();
         }
      }
   }
}

//+------------------------------------------------------------------+
void ManagePartialExits()
{
   double tp_distance = TpDistancePrice();
   if(tp_distance <= 0.0 || InpSplits <= 0)
      return;

   for(int i = PositionsTotal() - 1; i >= 0; i--)
   {
      ulong ticket = PositionGetTicket(i);
      if(ticket == 0 || !PositionSelectByTicket(ticket))
         continue;

      if(!IsOurPosition())
         continue;

      string kind;
      double initial_volume;
      int splits;
      if(!GetManagedPositionState(kind, initial_volume, splits))
         continue;

      double current_volume = PositionGetDouble(POSITION_VOLUME);
      double part_volume = NormalizeVolumeDown(initial_volume / splits);
      if(part_volume <= 0.0)
         part_volume = SymbolInfoDouble(_Symbol, SYMBOL_VOLUME_MIN);

      ulong identifier = (ulong)PositionGetInteger(POSITION_IDENTIFIER);
      double closed_volume = MathMax(0.0, initial_volume - current_volume);
      int next_index_by_volume = (int)MathFloor((closed_volume / part_volume) + 0.0001) + 1;
      int next_index_by_state = LoadClosedSteps(identifier) + 1;
      int next_index = next_index_by_volume;
      if(next_index_by_state > next_index)
         next_index = next_index_by_state;
      if(next_index > splits)
         continue;

      ENUM_POSITION_TYPE type = (ENUM_POSITION_TYPE)PositionGetInteger(POSITION_TYPE);
      double open_price = PositionGetDouble(POSITION_PRICE_OPEN);
      double target_price = open_price;
      bool hit = false;

      if(type == POSITION_TYPE_BUY)
      {
         target_price = NormalizePrice(open_price + next_index * tp_distance);
         hit = SymbolInfoDouble(_Symbol, SYMBOL_BID) >= target_price;
      }
      else if(type == POSITION_TYPE_SELL)
      {
         target_price = NormalizePrice(open_price - next_index * tp_distance);
         hit = SymbolInfoDouble(_Symbol, SYMBOL_ASK) <= target_price;
      }

      if(!hit)
         continue;

      double close_volume = part_volume;
      double min_lot = SymbolInfoDouble(_Symbol, SYMBOL_VOLUME_MIN);
      if(next_index >= splits || current_volume - part_volume < min_lot)
         close_volume = current_volume;

      close_volume = NormalizeVolumeDown(close_volume);
      if(close_volume <= 0.0)
         continue;

      double open_price_before_close = PositionGetDouble(POSITION_PRICE_OPEN);
      SavePositionState(identifier, kind, initial_volume, splits);
      if(kind == "C")
         SaveCoolingAnchor(type, open_price_before_close);

      AuditLog("REQUEST_PARTIAL_CLOSE", kind, (type == POSITION_TYPE_BUY ? "BUY" : "SELL"), identifier,
               close_volume, current_volume, target_price, "TP" + (string)next_index);

      if(trade.PositionClosePartial(ticket, close_volume, InpDeviationPoints))
      {
         SaveClosedSteps(identifier, next_index);

         if(PositionSelectByTicket(ticket))
         {
            SavePositionState((ulong)PositionGetInteger(POSITION_IDENTIFIER), kind, initial_volume, splits);
            double remaining = PositionGetDouble(POSITION_VOLUME);
            AuditLog("PARTIAL_CLOSE_OK", kind, (type == POSITION_TYPE_BUY ? "BUY" : "SELL"), identifier,
                     close_volume, remaining, target_price, "TP" + (string)next_index);
         }
         else
         {
            AuditLog("PARTIAL_CLOSE_FINAL", kind, (type == POSITION_TYPE_BUY ? "BUY" : "SELL"), identifier,
                     close_volume, 0.0, target_price, "TP" + (string)next_index);
         }

         if(CanOpenNewTrades() && (kind != "R" || InpRefillRecycles))
         {
            if(type == POSITION_TYPE_BUY)
               PlaceRefillPending(ORDER_TYPE_BUY_LIMIT, close_volume, target_price);
            else
               PlaceRefillPending(ORDER_TYPE_SELL_LIMIT, close_volume, target_price);
         }
      }
      else
      {
         AuditLog("PARTIAL_CLOSE_FAILED", kind, (type == POSITION_TYPE_BUY ? "BUY" : "SELL"), identifier,
                  close_volume, current_volume, target_price, "retcode=" + (string)trade.ResultRetcode());
      }
   }
}

//+------------------------------------------------------------------+
bool PendingDuplicateExists(ENUM_ORDER_TYPE order_type, double volume, double price, double tp)
{
   double tolerance = _Point * 0.5;

   for(int i = OrdersTotal() - 1; i >= 0; i--)
   {
      ulong ticket = OrderGetTicket(i);
      if(ticket == 0 || !OrderSelect(ticket))
         continue;

      if(OrderGetString(ORDER_SYMBOL) != _Symbol ||
         (ulong)OrderGetInteger(ORDER_MAGIC) != InpMagicNumber ||
         (ENUM_ORDER_TYPE)OrderGetInteger(ORDER_TYPE) != order_type)
      {
         continue;
      }

      double order_price = OrderGetDouble(ORDER_PRICE_OPEN);
      double order_volume = OrderGetDouble(ORDER_VOLUME_INITIAL);
      double order_tp = OrderGetDouble(ORDER_TP);

      if(MathAbs(order_price - price) <= tolerance &&
         MathAbs(order_volume - volume) <= SymbolInfoDouble(_Symbol, SYMBOL_VOLUME_STEP) * 0.5 &&
         MathAbs(order_tp - tp) <= tolerance)
      {
         return true;
      }
   }

   return false;
}

//+------------------------------------------------------------------+
bool PlaceRefillPending(ENUM_ORDER_TYPE order_type, double volume, double closed_at_price)
{
   if(!HasDailyTradeSlot())
   {
      AuditLog("REFILL_DAILY_LIMIT_BLOCKED", "R",
               (order_type == ORDER_TYPE_BUY_LIMIT ? "BUY_LIMIT" : "SELL_LIMIT"),
               0, volume, 0.0, closed_at_price,
               "daily_count=" + (string)g_daily_trade_count + "/" + (string)InpMaxDailyTrades);
      return false;
   }

   volume = NormalizeVolumeDown(volume);
   if(volume <= 0.0)
      return false;

   double pending_distance = PendingDistancePrice();
   double tp_distance = TpDistancePrice();

   double price = 0.0;
   double target_tp = 0.0;

   if(order_type == ORDER_TYPE_BUY_LIMIT)
   {
      price = NormalizePrice(closed_at_price - pending_distance);
      target_tp = NormalizePrice(price + tp_distance);
   }
   else if(order_type == ORDER_TYPE_SELL_LIMIT)
   {
      price = NormalizePrice(closed_at_price + pending_distance);
      target_tp = NormalizePrice(price - tp_distance);
   }
   else
   {
      return false;
   }

   double server_tp = InpUseServerTPForRefills ? target_tp : 0.0;

   if(PendingDuplicateExists(order_type, volume, price, server_tp))
   {
      AuditLog("REFILL_DUPLICATE_BLOCKED", "R", (order_type == ORDER_TYPE_BUY_LIMIT ? "BUY_LIMIT" : "SELL_LIMIT"),
               0, volume, 0.0, price, "duplicate");
      return false;
   }

   string comment = MakeComment("R", volume, 1);
   bool ok = false;

   if(order_type == ORDER_TYPE_BUY_LIMIT)
      ok = trade.BuyLimit(volume, price, _Symbol, 0.0, server_tp, ORDER_TIME_GTC, 0, comment);
   else
      ok = trade.SellLimit(volume, price, _Symbol, 0.0, server_tp, ORDER_TIME_GTC, 0, comment);

   AuditLog(ok ? "REFILL_PENDING_OK" : "REFILL_PENDING_FAILED", "R",
            (order_type == ORDER_TYPE_BUY_LIMIT ? "BUY_LIMIT" : "SELL_LIMIT"), 0, volume, 0.0, price,
            ok ? comment : "retcode=" + (string)trade.ResultRetcode());

   if(ok)
      RegisterDailyTrade("DAILY_TRADE_COUNT_PENDING", "R",
                         (order_type == ORDER_TYPE_BUY_LIMIT ? "BUY_LIMIT" : "SELL_LIMIT"),
                         volume, price);

   return ok;
}

//+------------------------------------------------------------------+
void CreatePanel()
{
   if(!InpShowPanel)
      return;

   if(ObjectFind(0, BUTTON_NAME) < 0)
   {
      ObjectCreate(0, BUTTON_NAME, OBJ_BUTTON, 0, 0, 0);
      ObjectSetInteger(0, BUTTON_NAME, OBJPROP_CORNER, CORNER_LEFT_UPPER);
      ObjectSetInteger(0, BUTTON_NAME, OBJPROP_XDISTANCE, 12);
      ObjectSetInteger(0, BUTTON_NAME, OBJPROP_YDISTANCE, 20);
      ObjectSetInteger(0, BUTTON_NAME, OBJPROP_XSIZE, 100);
      ObjectSetInteger(0, BUTTON_NAME, OBJPROP_YSIZE, 26);
      ObjectSetInteger(0, BUTTON_NAME, OBJPROP_FONTSIZE, 10);
   }

   for(int i = 0; i < PANEL_LINE_COUNT; i++)
   {
      string label_name = LABEL_PREFIX + (string)i;
      if(ObjectFind(0, label_name) < 0)
      {
         ObjectCreate(0, label_name, OBJ_LABEL, 0, 0, 0);
         ObjectSetInteger(0, label_name, OBJPROP_CORNER, CORNER_LEFT_UPPER);
         ObjectSetInteger(0, label_name, OBJPROP_XDISTANCE, 120);
         ObjectSetInteger(0, label_name, OBJPROP_YDISTANCE, 18 + i * 16);
         ObjectSetInteger(0, label_name, OBJPROP_FONTSIZE, 9);
         ObjectSetInteger(0, label_name, OBJPROP_COLOR, clrWhite);
      }
   }

   UpdatePanel();
}

//+------------------------------------------------------------------+
string CurrentStatusText()
{
   if(g_daily_stopped)
      return "Daily target reached";

   if(!IsAfterResumeTime())
      return "Waiting start time";

   if(!HasDailyTradeSlot())
      return "Daily trade limit reached";

   if(!g_trading_enabled)
      return "Manual OFF";

   return "Running";
}

//+------------------------------------------------------------------+
void UpdatePanel()
{
   if(!InpShowPanel)
      return;

   string button_text = g_trading_enabled ? "Trading ON" : "Trading OFF";
   ObjectSetString(0, BUTTON_NAME, OBJPROP_TEXT, button_text);
   ObjectSetInteger(0, BUTTON_NAME, OBJPROP_BGCOLOR, g_trading_enabled ? clrSeaGreen : clrFireBrick);
   ObjectSetInteger(0, BUTTON_NAME, OBJPROP_COLOR, clrWhite);

   string lines[PANEL_LINE_COUNT];
   lines[0] = "AdvancedGridEA 1.08";
   lines[1] = "Account: " + (string)AccountInfoInteger(ACCOUNT_LOGIN) + " | Symbol: " + _Symbol + " | Magic: " + (string)InpMagicNumber;
   lines[2] = "Daily balance: " + DoubleToString(g_day_balance, 2);
   lines[3] = "Daily target: " + DoubleToString(DailyTargetEquity(), 2);
   lines[4] = "Exposure: " + (HasAnyOurExposure() ? "Active - base blocked" : "Flat - base allowed");
   lines[5] = "Daily action: " + (InpCloseAllOnDailyTarget ? "Close all" : "Stop only");
   lines[6] = "Daily trades: " + (string)g_daily_trade_count + (InpUseDailyTradeLimit && InpMaxDailyTrades > 0 ? "/" + (string)InpMaxDailyTrades : "/unlimited");
   lines[7] = "Status: " + CurrentStatusText();

   for(int i = 0; i < PANEL_LINE_COUNT; i++)
   {
      string label_name = LABEL_PREFIX + (string)i;
      if(ObjectFind(0, label_name) < 0)
         continue;

      ObjectSetString(0, label_name, OBJPROP_TEXT, lines[i]);
      ObjectSetInteger(0, label_name, OBJPROP_COLOR, clrWhite);
   }
}

//+------------------------------------------------------------------+
//+------------------------------------------------------------------+
